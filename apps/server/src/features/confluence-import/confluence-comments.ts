import { sql } from 'kysely';
import { v7 } from 'uuid';
import { UserType } from '../../common/auth/user-type';
import type { FileTask } from '@akasha/db/types/entity.types';
import type { KyselyTransaction } from '@akasha/db/types/kysely.types';
import { load } from 'cheerio';
import { StarterKit } from '@tiptap/starter-kit';
import { LinkExtension, TiptapImage } from '@docmost/editor-ext';
import { posix } from 'node:path';
import { generateJSON } from '../../common/helpers/prosemirror/html';
import * as Y from 'yjs';
import {
  InlineCommentAnchor,
  markInlineComments,
} from './inline-comment-marks';

export interface ConfluenceComment {
  pageId: string;
  sourceId: string;
  parentSourceId: string | null;
  authorKey: string | null;
  authorUsername: string | null;
  authorName: string | null;
  authorEmail: string | null;
  createdAt: string;
  updatedAt: string | null;
  bodyHtml: string;
  type: 'page' | 'inline';
  selection: string | null;
  markerRef: string | null;
  resolved: boolean;
  anchor?: { text: string; prefix: string; suffix: string } | null;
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

export function commentDocument(
  html: string,
  filePath: string,
  pageUrls: Map<string, string>,
) {
  const $ = load(html, null, false);
  $('a[href]').each((_, el) => {
    const link = $(el);
    const href = link.attr('href') || '';
    const [file, fragment] = href.split('#', 2);
    const url = pageUrls.get(posix.join(posix.dirname(filePath), file));
    if (url) link.attr('href', fragment ? `${url}#${fragment}` : url);
  });
  return generateJSON($.html(), [
    StarterKit.configure({ link: false }),
    LinkExtension,
    TiptapImage,
  ]);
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
  const sourceToAkasha = new Map(
    stats.mappings
      .filter((mapping) => mapping.akashaPageId === pageId)
      .map((mapping) => [mapping.sourceCommentId, mapping.akashaCommentId]),
  );
  const remaining = [...comments];

  while (remaining.length > 0) {
    const deferred: ConfluenceComment[] = [];
    let insertedThisRound = 0;
    for (const comment of remaining) {
      if (
        comment.parentSourceId &&
        !sourceToAkasha.has(comment.parentSourceId)
      ) {
        deferred.push(comment);
        continue;
      }

      const authorKey =
        comment.authorEmail?.toLowerCase() ||
        comment.authorUsername?.toLowerCase() ||
        comment.authorKey?.toLowerCase() ||
        '';
      if (!authors.has(authorKey)) {
        const user = comment.authorEmail
          ? await trx
              .selectFrom('users')
              .select('id')
              .where('workspaceId', '=', task.workspaceId)
              .where('userType', '=', UserType.NORMAL)
              .where('deletedAt', 'is', null)
              .where(
                sql<string>`lower(email)`,
                '=',
                comment.authorEmail.toLowerCase(),
              )
              .executeTakeFirst()
          : null;
        authors.set(authorKey, user?.id ?? null);
      }

      const creatorId = authors.get(authorKey) ?? null;
      const creatorSnapshot =
        comment.authorName ||
        comment.authorEmail ||
        comment.authorUsername ||
        comment.authorKey ||
        'Unknown Confluence user';
      const id = v7();
      const content = commentDocument(comment.bodyHtml, filePath, pageUrls);
      if (!creatorId) {
        content.attrs = { ...content.attrs, confluenceAuthor: creatorSnapshot };
      }
      const createdAt = new Date(comment.createdAt);
      if (!Number.isFinite(+createdAt)) {
        throw new Error(`Invalid Confluence comment date: ${comment.sourceId}`);
      }
      const updatedAt = comment.updatedAt
        ? new Date(comment.updatedAt)
        : createdAt;
      const parentCommentId = comment.parentSourceId
        ? (sourceToAkasha.get(comment.parentSourceId) ?? null)
        : null;

      await trx
        .insertInto('comments')
        .values({
          id,
          pageId,
          spaceId: task.spaceId,
          workspaceId: task.workspaceId,
          creatorId,
          type: comment.type,
          selection: comment.selection,
          parentCommentId,
          content,
          resolvedAt: comment.resolved ? updatedAt : null,
          resolvedById: comment.resolved ? creatorId : null,
          createdAt,
          updatedAt,
        })
        .executeTakeFirstOrThrow();

      sourceToAkasha.set(comment.sourceId, id);
      stats.mappings.push({
        sourceCommentId: comment.sourceId,
        akashaCommentId: id,
        akashaPageId: pageId,
      });
      stats.imported++;
      if (creatorId) stats.matchedAuthors++;
      else stats.snapshotAuthors++;
      insertedThisRound++;
    }
    if (insertedThisRound === 0) {
      throw new Error(
        `Confluence comment parent cannot be resolved on page ${pageId}: ${deferred.map((comment) => comment.sourceId).join(', ')}`,
      );
    }
    remaining.splice(0, remaining.length, ...deferred);
  }

}

export async function applyInlineMarks(
  trx: KyselyTransaction,
  pageId: string,
  comments: ConfluenceComment[],
  sourceToAkasha: Map<string, string>,
  write: boolean,
) {
  const anchors: InlineCommentAnchor[] = [];
  for (const comment of comments) {
    if (comment.type !== 'inline' || comment.parentSourceId) continue;
    const commentId =
      sourceToAkasha.get(comment.sourceId) ??
      (write ? undefined : `source:${comment.sourceId}`);
    if (!commentId) continue;
    anchors.push({
      commentId,
      text: comment.anchor?.text || comment.selection || '',
      prefix: comment.anchor?.prefix,
      suffix: comment.anchor?.suffix,
      resolved: comment.resolved,
    });
  }
  if (anchors.length === 0) return { highlighted: 0, unanchored: 0 };
  const page = await trx
    .selectFrom('pages')
    .select('ydoc')
    .where('id', '=', pageId)
    .executeTakeFirstOrThrow();
  if (!page.ydoc) return { highlighted: 0, unanchored: anchors.length };

  const ydoc = new Y.Doc();
  try {
    Y.applyUpdate(ydoc, new Uint8Array(page.ydoc));
    const fragment = ydoc.getXmlFragment('default');
    let result!: ReturnType<typeof markInlineComments>;
    ydoc.transact(() => {
      result = markInlineComments(fragment, anchors, write);
    });
    if (write) {
      await trx
        .updateTable('pages')
        .set({ ydoc: Buffer.from(Y.encodeStateAsUpdate(ydoc)) })
        .where('id', '=', pageId)
        .execute();
    }
    return {
      highlighted: result.highlighted,
      unanchored: result.unmatched.length,
    };
  } finally {
    ydoc.destroy();
  }
}
