import { BadRequestException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import type { KyselyDB } from '@akasha/db/types/kysely.types';
import {
  CommentImportStats,
  ConfluenceComment,
  applyInlineMarks,
  insertComments,
} from './confluence-comments';

const count = z.number().int().nonnegative();
const commentSchema = z.object({
  pageId: z.string().regex(/^[1-9]\d*$/),
  sourceId: z.string().min(1),
  parentSourceId: z.string().nullable().optional(),
  authorKey: z.string().nullable().optional(),
  authorUsername: z.string().nullable().optional(),
  authorName: z.string().nullable().optional(),
  authorEmail: z.string().email().nullable().optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().nullable().optional(),
  bodyHtml: z.string(),
  type: z.enum(['page', 'inline']),
  selection: z.string().nullable().optional(),
  markerRef: z.string().nullable().optional(),
  resolved: z.boolean().optional(),
  anchor: z
    .object({
      text: z.string().max(10000),
      prefix: z.string().max(1000),
      suffix: z.string().max(1000),
    })
    .nullable()
    .optional(),
});
const commentsSchema = z.array(commentSchema).max(100000);
const statsSchema = z.object({
  detected: count,
  imported: count,
  matchedAuthors: count,
  snapshotAuthors: count,
  mappings: z.array(
    z.object({
      sourceCommentId: z.string(),
      akashaCommentId: z.uuid(),
      akashaPageId: z.uuid(),
    }),
  ),
});
const metadataSchema = z.looseObject({
  pageMappings: z
    .array(z.object({ confluencePageId: z.string(), akashaPageId: z.uuid() }))
    .min(1),
  confluence: z
    .looseObject({ commentImport: statsSchema.optional() })
    .optional(),
});

export async function backfillComments(
  db: KyselyDB,
  taskId: string,
  apply: boolean,
  spaceId: string,
  workspaceId: string,
  inputComments: unknown,
  checkEditAccess: (page: {
    id: string;
    spaceId: string;
    workspaceId: string;
  }) => Promise<unknown>,
) {
  const comments = commentsSchema.parse(inputComments) as ConfluenceComment[];
  return db
    .transaction()
    .setAccessMode(apply ? 'read write' : 'read only')
    .execute(async (trx) => {
      let query = trx
        .selectFrom('fileTasks')
        .selectAll()
        .where('workspaceId', '=', workspaceId)
        .where('spaceId', '=', spaceId)
        .where('id', '=', taskId)
        .where('type', '=', 'import')
        .where('source', '=', 'confluence')
        .where('status', '=', 'success')
        .where('deletedAt', 'is', null);
      if (apply) query = query.forUpdate();
      const task = await query.executeTakeFirst();
      if (!task) {
        throw new NotFoundException(
          'Successful Confluence import task not found: ' + taskId,
        );
      }

      const meta = metadataSchema.parse(task.metadata);
      const stats: CommentImportStats = meta.confluence?.commentImport ?? {
        detected: 0,
        imported: 0,
        matchedAuthors: 0,
        snapshotAuthors: 0,
        mappings: [],
      };
      if (
        stats.mappings.length !== stats.imported ||
        stats.detected !== stats.imported
      ) {
        throw new BadRequestException('Incomplete comment import metadata');
      }

      const mapped = new Map(
        meta.pageMappings.map((page) => [
          page.confluencePageId,
          page.akashaPageId,
        ]),
      );
      if (mapped.size !== meta.pageMappings.length) {
        throw new BadRequestException('Duplicate source page mapping');
      }
      const space = await trx
        .selectFrom('spaces')
        .select('slug')
        .where('workspaceId', '=', task.workspaceId)
        .where('id', '=', task.spaceId)
        .executeTakeFirstOrThrow();
      const destinations = await trx
        .selectFrom('pages')
        .select(['id', 'slugId', 'title', 'spaceId', 'workspaceId'])
        .where('workspaceId', '=', task.workspaceId)
        .where('spaceId', '=', task.spaceId)
        .where('deletedAt', 'is', null)
        .where('id', 'in', Array.from(mapped.values()))
        .execute();
      const byId = new Map(destinations.map((page) => [page.id, page]));
      const pageUrls = new Map(
        meta.pageMappings.map((mapping) => {
          const page = byId.get(mapping.akashaPageId);
          return [
            mapping.confluencePageId + '.html',
            page ? `/s/${space.slug}/p/${page.slugId}` : '',
          ];
        }),
      );
      const seen = new Set(
        stats.mappings.map(
          (mapping) => `${mapping.akashaPageId}/${mapping.sourceCommentId}`,
        ),
      );
      const authors = new Map<string, string | null>();
      const commentsByPage = new Map<string, ConfluenceComment[]>();
      for (const comment of comments) {
        const pageId = mapped.get(comment.pageId);
        if (!pageId) {
          throw new BadRequestException(
            `Comment ${comment.sourceId} references unmapped Confluence page ${comment.pageId}`,
          );
        }
        const page = byId.get(pageId);
        if (!page)
          throw new BadRequestException(
            `Destination page is missing: ${pageId}`,
          );
        const list = commentsByPage.get(pageId) ?? [];
        list.push({
          ...comment,
          parentSourceId: comment.parentSourceId ?? null,
          resolved: comment.resolved ?? false,
        });
        commentsByPage.set(pageId, list);
      }

      const pages = [];
      let pending = 0;
      let skipped = 0;
      let highlighted = 0;
      let unanchored = 0;
      for (const [pageId, pageComments] of commentsByPage) {
        const page = byId.get(pageId)!;
        await checkEditAccess(page);
        const fresh = pageComments.filter(
          (comment) => !seen.has(`${pageId}/${comment.sourceId}`),
        );
        const confluencePageId = meta.pageMappings.find(
          (mapping) => mapping.akashaPageId === pageId,
        )?.confluencePageId;
        pending += fresh.length;
        skipped += pageComments.length - fresh.length;
        if (apply && fresh.length > 0) {
          await insertComments(
            trx,
            task,
            pageId,
            `${confluencePageId}.html`,
            fresh,
            pageUrls,
            authors,
            stats,
          );
        }
        const pageMappings = new Map(
          stats.mappings
            .filter((mapping) => mapping.akashaPageId === pageId)
            .map((mapping) => [mapping.sourceCommentId, mapping.akashaCommentId]),
        );
        // Re-applied for already imported comments too, so reruns repair marks.
        const marks = await applyInlineMarks(
          trx,
          pageId,
          pageComments,
          pageMappings,
          apply,
        );
        highlighted += marks.highlighted;
        unanchored += marks.unanchored;
        pages.push({
          confluencePageId,
          title: page.title,
          pending: fresh.length,
          alreadyImported: pageComments.length - fresh.length,
          highlighted: marks.highlighted,
          unanchored: marks.unanchored,
        });
      }

      if (apply && pending > 0) {
        const original =
          task.metadata as import('@akasha/db/types/db').JsonObject;
        const metadata = {
          ...original,
          confluence: {
            ...meta.confluence,
            commentImport: JSON.parse(JSON.stringify(stats)),
          },
        } as import('@akasha/db/types/db').JsonObject;
        await trx
          .updateTable('fileTasks')
          .set({
            metadata,
          })
          .where('id', '=', task.id)
          .executeTakeFirstOrThrow();
      }
      return {
        space: space.slug,
        taskId,
        pages,
        pending,
        alreadyImported: skipped,
        inserted: apply ? pending : 0,
        highlighted,
        unanchored,
      };
    });
}
