import { BadRequestException, NotFoundException } from '@nestjs/common';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { load } from 'cheerio';
import { z } from 'zod';
import type { KyselyDB } from '@akasha/db/types/kysely.types';
import { sanitizeFileName } from '../../common/helpers';
import { parseConfluencePageId } from './confluence-page-mapping';
import { extractComments, insertComments } from './confluence-comments';

const count = z.number().int().nonnegative();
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

export async function contentDir(root: string) {
  const dirs = [
    root,
    ...(await fs.readdir(root, { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => path.join(root, e.name)),
  ];
  for (const dir of dirs)
    if ((await fs.readdir(dir)).includes('index.html')) return dir;
  throw new BadRequestException('Confluence ZIP must contain index.html');
}

// Reuse files attached to this destination page by the original import.
async function resolveCommentFiles(
  html: string,
  aliases: Map<string, string>,
  dir: string,
  attachments: {
    id: string;
    fileName: string;
    fileSize: string | number | bigint | null;
  }[],
  context: string,
) {
  const $ = load(html, null, false);
  for (const el of $('img[src], a[href], video[src], audio[src]').toArray()) {
    const node = $(el),
      attr = node.is('a') ? 'href' : 'src',
      url = node.attr(attr)!;
    if (/^(?:https?:|\/\/|\/api\/files\/)/i.test(url)) continue;
    const rel = decodeURIComponent(url.split(/[?#]/, 1)[0]).replace(
      /^\.\//,
      '',
    );
    if (!rel.startsWith('attachments/')) {
      if (!node.is('a'))
        throw new BadRequestException(
          `Unsupported media reference in ${context}`,
        );
      continue;
    }
    const file = path.resolve(dir, rel);
    if (!file.startsWith(path.resolve(dir, 'attachments') + path.sep))
      throw new BadRequestException(`Invalid attachment path in ${context}`);
    const size = (await fs.stat(file)).size;
    const original =
      node.attr('data-linked-resource-default-alias') ||
      aliases.get(url) ||
      path.basename(rel);
    const ext = path.extname(original);
    const name =
      sanitizeFileName(path.basename(original, ext)) + ext.toLowerCase();
    const matches = attachments.filter(
      (a) => a.fileName === name && Number(a.fileSize) === size,
    );
    if (matches.length !== 1)
      throw new BadRequestException(
        `Expected one existing attachment for ${context}: ${name} (${matches.length} matches)`,
      );
    const attachment = matches[0];
    node
      .attr(
        attr,
        '/api/files/' +
          attachment.id +
          '/' +
          encodeURIComponent(attachment.fileName),
      )
      .attr('data-attachment-id', attachment.id);
  }
  return $.html();
}

export async function backfillComments(
  db: KyselyDB,
  dir: string,
  taskId: string,
  apply: boolean,
  spaceId: string,
  workspaceId: string,
  checkEditAccess: (page: {
    id: string;
    spaceId: string;
    workspaceId: string;
  }) => Promise<unknown>,
) {
  const files = (await fs.readdir(dir)).filter(
    (f) => f.endsWith('.html') && f !== 'index.html',
  );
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
      if (!task)
        throw new NotFoundException(
          'Successful Confluence import task not found: ' + taskId,
        );
      const meta = metadataSchema.parse(task.metadata);
      const stats = meta.confluence?.commentImport ?? {
        detected: 0,
        imported: 0,
        matchedAuthors: 0,
        snapshotAuthors: 0,
        mappings: [],
      };
      if (
        stats.mappings.length !== stats.imported ||
        stats.detected !== stats.imported
      )
        throw new BadRequestException('Incomplete comment import metadata');
      const seen = new Set(
        stats.mappings.map((m) => m.akashaPageId + '/' + m.sourceCommentId),
      );
      const mapped = new Map(
        meta.pageMappings.map((p) => [p.confluencePageId, p.akashaPageId]),
      );
      if (mapped.size !== meta.pageMappings.length)
        throw new BadRequestException('Duplicate source page mapping');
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
      const byId = new Map(destinations.map((p) => [p.id, p]));
      const urls = new Map<string, string>();
      const zipIds = new Set<string>();
      for (const file of files) {
        const sourceId = parseConfluencePageId(file);
        if (!sourceId) continue;
        if (zipIds.has(sourceId))
          throw new BadRequestException('Duplicate ZIP page ID: ' + sourceId);
        zipIds.add(sourceId);
        const page = byId.get(mapped.get(sourceId));
        if (page) urls.set(file, '/s/' + space.slug + '/p/' + page.slugId);
      }
      for (const sourceId of mapped.keys())
        if (!zipIds.has(sourceId))
          throw new BadRequestException('ZIP is missing task page ' + sourceId);
      const authors = new Map<string, string | null>();
      const pages = [];
      let pending = 0,
        skipped = 0;
      for (const file of files) {
        const $ = load(await fs.readFile(path.join(dir, file), 'utf8'));
        $('script,style').remove();
        const comments = extractComments($, file);
        if (!comments.length) continue;
        const page = byId.get(mapped.get(parseConfluencePageId(file)));
        if (!page)
          throw new BadRequestException(
            'No active destination page in task for ' + file,
          );
        await checkEditAccess(page);
        const fresh = comments.filter(
          (c) => !seen.has(page.id + '/' + c.sourceId),
        );
        pages.push({
          file,
          title: page.title,
          pending: fresh.length,
          alreadyImported: comments.length - fresh.length,
        });
        pending += fresh.length;
        skipped += comments.length - fresh.length;
        if (!fresh.length) continue;
        const aliases = new Map<string, string>();
        $('div.greybox a[href]').each((_, a) => {
          aliases.set($(a).attr('href')!, $(a).text().trim());
        });
        const attachments = await trx
          .selectFrom('attachments')
          .select(['id', 'fileName', 'fileSize'])
          .where('workspaceId', '=', task.workspaceId)
          .where('spaceId', '=', task.spaceId)
          .where('pageId', '=', page.id)
          .where('deletedAt', 'is', null)
          .execute();
        for (const c of fresh)
          c.html = await resolveCommentFiles(
            c.html,
            aliases,
            dir,
            attachments,
            file + '#comment-' + c.sourceId,
          );
        if (apply)
          await insertComments(
            trx,
            task,
            page.id,
            file,
            fresh,
            urls,
            authors,
            stats,
          );
      }
      if (apply && pending) {
        const original =
          task.metadata as import('@akasha/db/types/db').JsonObject;
        await trx
          .updateTable('fileTasks')
          .set({
            metadata: {
              ...original,
              confluence: { ...meta.confluence, commentImport: stats },
            },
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
      };
    });
}
