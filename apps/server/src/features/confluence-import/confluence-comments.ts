import { sql } from 'kysely';
import { v7 } from 'uuid';
import { UserType } from '../../common/auth/user-type';
import type { FileTask } from '@akasha/db/types/entity.types';
import type { KyselyTransaction } from '@akasha/db/types/kysely.types';
import { CheerioAPI, load } from 'cheerio';
import { StarterKit } from '@tiptap/starter-kit';
import { LinkExtension, TiptapImage } from '@docmost/editor-ext';
import { posix } from 'node:path';
import { generateJSON } from '../../common/helpers/prosemirror/html';

export interface ConfluenceComment {
  sourceId: string;
  author: string;
  createdAt: Date;
  html: string;
}

export function extractComments(
  $: CheerioAPI,
  filePath: string,
): ConfluenceComment[] {
  const section = $('h2#comments').closest('.pageSection');
  const comments: ConfluenceComment[] = [];
  const ids = new Set<string>();
  for (const row of section
    .children('table')
    .children('tbody, thead, tfoot')
    .children('tr')
    .toArray()) {
    const cell = $(row).children('td');
    const anchor = cell.children('a[name]').attr('name') ?? '(missing anchor)';
    const sourceId = /^comment-(\d+)$/.exec(anchor)?.[1];
    const body = cell.children('font.smallfont');
    const metadata = cell.children('div.smallfont').text().trim();
    const match =
      /^Posted by\s+(.+?)\s+at\s+(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)$/.exec(
        metadata,
      );
    if (
      !sourceId ||
      ids.has(sourceId) ||
      !match ||
      body.length !== 1 ||
      !body.html()?.trim()
    ) {
      throw new Error(`Invalid Confluence comment in ${filePath} at ${anchor}`);
    }
    // HTML exports from this instance use Asia/Shanghai wall time.
    const localTime = `${match[2]}T${match[3]}`;
    const createdAt = new Date(localTime + '+08:00');
    if (
      !Number.isFinite(+createdAt) ||
      new Date(+createdAt + 8 * 3600000).toISOString().slice(0, 19) !==
        localTime
    ) {
      throw new Error(
        `Invalid Confluence comment date in ${filePath} at ${anchor}`,
      );
    }
    ids.add(sourceId);
    comments.push({
      sourceId,
      author: match[1].trim(),
      createdAt,
      html: body.html()!,
    });
  }
  if (section.find('a[name^="comment-"]').length !== comments.length) {
    throw new Error(`Unexpected Confluence comment structure in ${filePath}`);
  }
  section.remove();
  return comments;
}

// Parse with the comment editor's schema. Attachment blocks are downloadable links.
export function commentDocument(
  html: string,
  filePath: string,
  pageUrls: Map<string, string>,
) {
  const $ = load(html, null, false);
  $(
    '[data-type="attachment"], [data-type="pdf"], [data-type="drawio"], video, audio',
  ).each((_, el) => {
    const node = $(el);
    const url =
      node.attr('data-attachment-url') ||
      node.attr('src') ||
      node.attr('data-src');
    if (url)
      node.replaceWith(
        $('<a>')
          .attr('href', url)
          .text(
            node.attr('data-attachment-name') || url.split('/').pop() || url,
          ),
      );
  });
  $('a[href]').each((_, el) => {
    const link = $(el);
    const [file, fragment] = link.attr('href')!.split('#', 2);
    const url = pageUrls.get(posix.join(posix.dirname(filePath), file));
    if (url) link.attr('href', fragment ? `${url}#${fragment}` : url);
  });
  return generateJSON($.html(), [
    StarterKit.configure({ link: false }),
    LinkExtension,
    TiptapImage,
  ]);
}

export interface CommentImportStats {
  detected: number;
  imported: number;
  matchedAuthors: number;
  snapshotAuthors: number;
  mappings: {
    sourceCommentId: string;
    akashaCommentId: string;
    akashaPageId: string;
  }[];
}

export async function insertComments(
  trx: KyselyTransaction,
  task: FileTask,
  pageId: string,
  filePath: string,
  comments: ConfluenceComment[],
  pageUrls: Map<string, string>,
  authors: Map<string, string | null>,
  stats: CommentImportStats,
) {
  stats.detected += comments.length;
  for (const comment of comments) {
    const email = comment.author.toLowerCase();
    if (!authors.has(email)) {
      const user = email.includes('@')
        ? await trx
            .selectFrom('users')
            .select('id')
            .where('workspaceId', '=', task.workspaceId)
            .where('userType', '=', UserType.NORMAL)
            .where('deletedAt', 'is', null)
            .where(sql<string>`lower(email)`, '=', email)
            .executeTakeFirst()
        : null;
      authors.set(email, user?.id ?? null);
    }
    const creatorId = authors.get(email) ?? null;
    const id = v7();
    const content = commentDocument(comment.html, filePath, pageUrls);
    if (!creatorId)
      content.attrs = { ...content.attrs, confluenceAuthor: comment.author };
    await trx
      .insertInto('comments')
      .values({
        id,
        pageId,
        spaceId: task.spaceId,
        workspaceId: task.workspaceId,
        creatorId,
        type: 'page',
        selection: null,
        parentCommentId: null,
        content,
        createdAt: comment.createdAt,
        updatedAt: comment.createdAt,
      })
      .executeTakeFirstOrThrow();
    stats.mappings.push({
      sourceCommentId: comment.sourceId,
      akashaCommentId: id,
      akashaPageId: pageId,
    });
    stats.imported++;
    if (creatorId) stats.matchedAuthors++;
    else stats.snapshotAuthors++;
  }
}
