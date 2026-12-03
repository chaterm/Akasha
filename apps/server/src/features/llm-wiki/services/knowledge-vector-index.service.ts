import { Injectable, Logger } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { sql } from 'kysely';
import { KyselyDB } from '@akasha/db/types/kysely.types';
import { toSql as vectorToSql } from 'pgvector';
import {
  ConfiguredKnowledgeEmbeddingProvider,
  KnowledgeEmbedding,
} from './knowledge-embedding-provider.service';
import { mapKnowledgeOperations } from './knowledge-operation-budget';
import { KnowledgeEmbeddingRebuildBatchRepo } from '@akasha/db/repos/llm-wiki/knowledge-embedding-rebuild-batch.repo';
import { hashKnowledgeContent } from './knowledge-stable-id';
import { ATTACHMENT_EVIDENCE_STABLE_KEY_NAMESPACE } from '../adapters/knowledge-attachment-evidence';
import {
  structuralEmbeddingText,
  tableRowEmbeddingText,
} from '../chunking/knowledge-structural-chunker';

export type KnowledgeVectorIndexResult = 'created' | 'exists' | 'exact-only';

const MAX_HNSW_VECTOR_DIMENSIONS = 2000;
const PROFILE_PATTERN = /^[a-f0-9]{64}$/;
const ATTACHMENT_EVIDENCE_PREFIX = `${ATTACHMENT_EVIDENCE_STABLE_KEY_NAMESPACE}:`;

type RebuildChunk = {
  id: string;
  text: string;
  headingPath: unknown;
  stableKey: string;
  pageType: string | null;
  artifactTitle: string;
  sourceTitle: string | null;
};

@Injectable()
export class KnowledgeVectorIndexService {
  private readonly logger = new Logger(KnowledgeVectorIndexService.name);
  private readonly inFlight = new Map<
    string,
    Promise<KnowledgeVectorIndexResult>
  >();

  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly embeddingProvider: ConfiguredKnowledgeEmbeddingProvider,
    private readonly rebuildBatchRepo: KnowledgeEmbeddingRebuildBatchRepo,
  ) {}

  async rebuildSpaceEmbeddings(input: {
    workspaceId: string;
    spaceId: string;
    afterChunkId?: string;
    embeddingConcurrency?: number;
    abortSignal?: AbortSignal;
  }): Promise<{
    rebuiltChunkCount: number;
    failedChunkIds?: string[];
    nextCursor?: string;
  }> {
    const chunks = await this.findActiveChunksForSpace({
      workspaceId: input.workspaceId,
      spaceId: input.spaceId,
      afterChunkId: input.afterChunkId,
      limit: 50,
    });
    if (chunks.length === 0) return { rebuiltChunkCount: 0 };
    const batchStartedAt = Date.now();
    const outcomes = await mapKnowledgeOperations(
      chunks,
      async (chunk) => {
        const text = embeddingInput(chunk);
        const embedding = input.abortSignal
          ? await this.embeddingProvider.embedQuery(text, {
              abortSignal: input.abortSignal,
            })
          : await this.embeddingProvider.embedQuery(text);
        return { id: chunk.id, text, embedding };
      },
      input.embeddingConcurrency === undefined
        ? undefined
        : { concurrency: input.embeddingConcurrency },
    );
    const rebuilt = outcomes
      .filter(
        (
          outcome,
        ): outcome is typeof outcome & { embedding: KnowledgeEmbedding } =>
          Boolean(outcome.embedding),
      )
      .map(({ id, text, embedding }) => ({
        id,
        ...embedding,
        inputHash: hashKnowledgeContent(text),
      }));
    const failedChunkIds = outcomes
      .filter((outcome) => !outcome.embedding)
      .map((outcome) => outcome.id);

    if (rebuilt.length > 0) {
      await this.persistRebuiltEmbeddings({
        workspaceId: input.workspaceId,
        spaceId: input.spaceId,
        chunks: rebuilt,
      });
    }

    await this.recordRebuildBatch({
      workspaceId: input.workspaceId,
      spaceId: input.spaceId,
      chunks: rebuilt,
      failedCount: failedChunkIds.length,
      durationMs: Math.max(0, Date.now() - batchStartedAt),
    });

    const profiles = new Map<string, number>();
    for (const chunk of rebuilt) {
      profiles.set(chunk.profile, chunk.dimensions);
    }
    await Promise.all(
      [...profiles].map(([profile, dimensions]) =>
        this.ensureProfileIndex({ profile, dimensions }),
      ),
    );

    return {
      rebuiltChunkCount: rebuilt.length,
      ...(failedChunkIds.length > 0 ? { failedChunkIds } : {}),
      ...(chunks.length === 50
        ? { nextCursor: chunks[chunks.length - 1].id }
        : {}),
    };
  }

  protected async findActiveChunksForSpace(input: {
    workspaceId: string;
    spaceId: string;
    afterChunkId?: string;
    limit: number;
  }): Promise<RebuildChunk[]> {
    return this.db
      .selectFrom('knowledgeChunks as chunk')
      .innerJoin('knowledgePages as page', (join) =>
        join
          .onRef('page.id', '=', 'chunk.knowledgePageId')
          .onRef('page.workspaceId', '=', 'chunk.workspaceId'),
      )
      .select([
        'chunk.id',
        'chunk.text',
        'chunk.headingPath',
        'chunk.stableKey',
        'page.pageType',
        'page.title as artifactTitle',
      ])
      .select((eb) =>
        eb
          .selectFrom('knowledgeChunkSources as source')
          .innerJoin('pages as sourcePage', (join) =>
            join
              .onRef('sourcePage.id', '=', 'source.sourcePageId')
              .onRef('sourcePage.workspaceId', '=', 'source.workspaceId'),
          )
          .select(({ fn, val }) =>
            fn.coalesce('sourcePage.title', val('')).as('title'),
          )
          .whereRef('source.chunkId', '=', 'chunk.id')
          .whereRef('source.workspaceId', '=', 'chunk.workspaceId')
          .where(({ or, eb }) =>
            or([
              eb('page.pageType', '=', 'original_source'),
              eb('chunk.stableKey', 'like', 'table-row:%'),
              eb('chunk.stableKey', 'like', `${ATTACHMENT_EVIDENCE_PREFIX}%`),
            ]),
          )
          .orderBy('source.sourcePageId', 'asc')
          .limit(1)
          .as('sourceTitle'),
      )
      .where('chunk.workspaceId', '=', input.workspaceId)
      .where('chunk.spaceId', '=', input.spaceId)
      .where('chunk.staleAt', 'is', null)
      .$if(Boolean(input.afterChunkId), (query) =>
        query.where('chunk.id', '>', input.afterChunkId!),
      )
      .orderBy('chunk.id', 'asc')
      .limit(input.limit)
      .execute();
  }

  protected async recordRebuildBatch(input: {
    workspaceId: string;
    spaceId: string;
    chunks: Array<KnowledgeEmbedding & { id: string }>;
    failedCount: number;
    durationMs: number;
  }): Promise<void> {
    const tokenValues = input.chunks
      .map((chunk) => chunk.totalTokens)
      .filter((value): value is number => typeof value === 'number');
    const first = input.chunks[0];

    try {
      await this.rebuildBatchRepo.recordBatch({
        workspaceId: input.workspaceId,
        spaceId: input.spaceId,
        chunkCount: input.chunks.length,
        failedCount: input.failedCount,
        totalTokens: tokenValues.length
          ? tokenValues.reduce((sum, value) => sum + value, 0)
          : null,
        durationMs: input.durationMs,
        embeddingProfile: first?.profile ?? null,
        embeddingModel: first?.model ?? null,
      });
    } catch (error) {
      this.logger.warn(
        { err: error },
        'Unable to record embedding rebuild batch usage',
      );
    }
  }

  protected async persistRebuiltEmbeddings(input: {
    workspaceId: string;
    spaceId: string;
    chunks: Array<KnowledgeEmbedding & { id: string; inputHash: string }>;
  }): Promise<void> {
    if (input.chunks.length === 0) return;

    await this.db.transaction().execute(async (trx) => {
      const values = input.chunks.map(
        (chunk) =>
          sql`(
          ${chunk.id}::uuid,
          ${vectorToSql(chunk.vector)}::vector,
          ${chunk.inputHash}::text,
          ${chunk.profile}::text,
          ${chunk.model}::text,
          ${chunk.dimensions}::integer
        )`,
      );

      await sql`
        UPDATE knowledge_chunks AS chunk
        SET embedding = updates.embedding,
            embedding_input_hash = updates.embedding_input_hash,
            embedding_profile = updates.embedding_profile,
            embedding_model = updates.embedding_model,
            embedding_dimensions = updates.embedding_dimensions
        FROM (VALUES ${sql.join(values)}) AS updates(
          id,
          embedding,
          embedding_input_hash,
          embedding_profile,
          embedding_model,
          embedding_dimensions
        )
        WHERE chunk.id = updates.id
          AND chunk.workspace_id = ${input.workspaceId}
          AND chunk.space_id = ${input.spaceId}
          AND chunk.stale_at IS NULL
      `.execute(trx);
    });
  }

  async ensureProfileIndex(input: {
    profile: string;
    dimensions: number;
  }): Promise<KnowledgeVectorIndexResult> {
    validateInput(input);
    if (input.dimensions > MAX_HNSW_VECTOR_DIMENSIONS) {
      return 'exact-only';
    }

    const key = `${input.profile}:${input.dimensions}`;
    const existingRequest = this.inFlight.get(key);
    if (existingRequest) return existingRequest;

    const request = this.createProfileIndex(input).finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, request);

    return request;
  }

  private async createProfileIndex(input: {
    profile: string;
    dimensions: number;
  }): Promise<KnowledgeVectorIndexResult> {
    const identifier = indexIdentifier(input);

    try {
      const existing = await this.executeStatement(
        `SELECT EXISTS (
          SELECT 1 FROM pg_indexes
          WHERE schemaname = current_schema()
            AND indexname = '${identifier}'
        ) AS exists`,
      );
      if (existing.rows[0]?.exists === true) return 'exists';

      await this.executeStatement(
        `CREATE INDEX IF NOT EXISTS ${identifier}
          ON knowledge_chunks USING hnsw
            ((embedding::vector(${input.dimensions})) vector_cosine_ops)
          WHERE embedding_profile = '${input.profile}'
            AND embedding_dimensions = ${input.dimensions}
            AND stale_at IS NULL
            AND embedding IS NOT NULL`,
      );

      return 'created';
    } catch (error) {
      this.logger.warn(
        { identifier, err: error },
        'Unable to create vector index; exact search remains available',
      );
      return 'exact-only';
    }
  }

  protected async executeStatement(
    statement: string,
  ): Promise<{ rows: readonly Record<string, unknown>[] }> {
    return sql<Record<string, unknown>>`${sql.raw(statement)}`.execute(this.db);
  }
}

function validateInput(input: { profile: string; dimensions: number }): void {
  if (!PROFILE_PATTERN.test(input.profile)) {
    throw new Error('Embedding profile must be a lowercase SHA-256 digest');
  }
  if (!Number.isInteger(input.dimensions) || input.dimensions <= 0) {
    throw new Error('Embedding dimensions must be a positive integer');
  }
}

function indexIdentifier(input: {
  profile: string;
  dimensions: number;
}): string {
  return `idx_kc_hnsw_${input.profile.slice(0, 12)}_${input.dimensions}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function embeddingInput(chunk: RebuildChunk): string {
  const headingPath = Array.isArray(chunk.headingPath)
    ? chunk.headingPath.filter(
        (value): value is string => typeof value === 'string' && Boolean(value),
      )
    : [];
  const sourceTitle = chunk.sourceTitle ?? '';
  if (chunk.stableKey?.startsWith('table-row:')) {
    return tableRowEmbeddingText(sourceTitle, headingPath, chunk.text);
  }

  if (
    chunk.pageType === 'original_source' ||
    chunk.stableKey?.startsWith(ATTACHMENT_EVIDENCE_PREFIX)
  ) {
    return structuralEmbeddingText(sourceTitle, headingPath, chunk.text);
  }
  return structuralEmbeddingText(chunk.artifactTitle, headingPath, chunk.text);
}
