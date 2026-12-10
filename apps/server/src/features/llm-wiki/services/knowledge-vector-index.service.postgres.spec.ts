import { Kysely, sql } from 'kysely';
import { PostgresJSDialect } from 'kysely-postgres-js';
import * as postgres from 'postgres';
import { DbInterface } from '@akasha/db/types/db.interface';
import { normalizePostgresUrl } from '../../../common/helpers';
import { KnowledgeVectorIndexService } from './knowledge-vector-index.service';

const databaseUrl = process.env.AKASHA_MIGRATION_TEST_DATABASE_URL?.trim();
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres('KnowledgeVectorIndexService PostgreSQL updates', () => {
  it('writes a batch in one statement and preserves rows outside its active scope', async () => {
    const updateQueries: string[] = [];
    const db = new Kysely<DbInterface>({
      dialect: new PostgresJSDialect({
        postgres: postgres(normalizePostgresUrl(databaseUrl!), { max: 1 }),
      }),
      log: ({ query }) => {
        if (/^\s*update\b/i.test(query.sql)) updateQueries.push(query.sql);
      },
    });
    try {
      await sql`create extension if not exists vector`.execute(db);
      await sql`
        create temp table knowledge_chunks (
          id uuid primary key,
          workspace_id uuid not null,
          space_id uuid not null,
          stale_at timestamptz,
          embedding vector,
          embedding_input_hash text,
          embedding_profile text,
          embedding_model text,
          embedding_dimensions integer,
          check (vector_dims(embedding) = embedding_dimensions)
        )
      `.execute(db);
      await sql`
        insert into knowledge_chunks (id, workspace_id, space_id, stale_at)
        values
          (${id(1)}, ${id(10)}, ${id(20)}, null),
          (${id(2)}, ${id(10)}, ${id(20)}, null),
          (${id(3)}, ${id(10)}, ${id(20)}, now()),
          (${id(4)}, ${id(10)}, ${id(21)}, null),
          (${id(5)}, ${id(11)}, ${id(20)}, null)
      `.execute(db);
      class TestService extends KnowledgeVectorIndexService {
        persist = this.persistRebuiltEmbeddings;
      }
      const service = new TestService(db, {} as never, {} as never);
      const chunks = [1, 2, 3, 4, 5].map((number) => ({
        id: id(number),
        inputHash: `hash-${number}`,
        profile: `profile-${number}`,
        model: `model-${number}`,
        vector: Array<number>(number).fill(number),
        dimensions: number,
      }));
      const scope = { workspaceId: id(10), spaceId: id(20) };
      const readRows = () =>
        sql`
        select id, embedding::text as vector, embedding_input_hash,
               embedding_profile, embedding_model, embedding_dimensions
        from knowledge_chunks order by id
      `.execute(db);

      await service.persist({ ...scope, chunks });
      expect(updateQueries).toHaveLength(1);
      const { rows } = await readRows();
      expect(rows.slice(0, 2)).toEqual([
        {
          id: id(1),
          vector: '[1]',
          embedding_input_hash: 'hash-1',
          embedding_profile: 'profile-1',
          embedding_model: 'model-1',
          embedding_dimensions: 1,
        },
        {
          id: id(2),
          vector: '[2,2]',
          embedding_input_hash: 'hash-2',
          embedding_profile: 'profile-2',
          embedding_model: 'model-2',
          embedding_dimensions: 2,
        },
      ]);
      for (const row of rows.slice(2))
        expect(row).toMatchObject({ vector: null });

      await expect(
        service.persist({
          ...scope,
          chunks: [
            { ...chunks[0], inputHash: 'changed' },
            { ...chunks[1], dimensions: 1 },
          ],
        }),
      ).rejects.toMatchObject({ code: '23514' });
      expect((await readRows()).rows).toEqual(rows);
    } finally {
      await db.destroy();
    }
  });
});

function id(value: number): string {
  return `00000000-0000-0000-0000-${String(value).padStart(12, '0')}`;
}
