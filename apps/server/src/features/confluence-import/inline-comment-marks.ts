import * as Y from 'yjs';

export interface InlineCommentAnchor {
  commentId: string;
  text: string;
  prefix?: string | null;
  suffix?: string | null;
  resolved: boolean;
}

interface CharRef {
  item: Y.XmlText;
  offset: number;
  code: boolean;
}

const WHITESPACE = /\s/;
const USED_PENALTY = 100000;

function stripWhitespace(value: string | null | undefined) {
  return (value ?? '').replace(/\s+/g, '');
}

function commonSuffix(a: string, b: string) {
  let n = 0;
  while (
    n < a.length &&
    n < b.length &&
    a[a.length - 1 - n] === b[b.length - 1 - n]
  )
    n++;
  return n;
}

function commonPrefix(a: string, b: string) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/**
 * Locate Confluence inline comments in the Y document and (optionally) write
 * comment marks. Matching works on whitespace-free text taken straight from
 * the Y.XmlText nodes, so it never converts ProseMirror positions, and uses the
 * prefix/suffix captured around the marker in the export HTML to pick the
 * right occurrence when the selected text appears more than once.
 */
export function markInlineComments(
  fragment: Y.XmlFragment,
  anchors: InlineCommentAnchor[],
  write: boolean,
) {
  const chars: CharRef[] = [];
  let text = '';
  const existing: Array<{
    item: Y.XmlText;
    offset: number;
    length: number;
    commentId: string;
    start: number;
  }> = [];

  const visit = (node: unknown, code: boolean) => {
    if (node instanceof Y.XmlText) {
      let offset = 0;
      for (const op of node.toDelta() as Array<{
        insert: unknown;
        attributes?: { comment?: { commentId?: string } };
      }>) {
        if (typeof op.insert !== 'string') {
          offset += 1;
          continue;
        }
        const commentId = op.attributes?.comment?.commentId;
        if (commentId) {
          existing.push({
            item: node,
            offset,
            length: op.insert.length,
            commentId,
            start: text.length,
          });
        }
        for (let i = 0; i < op.insert.length; i++) {
          const ch = op.insert[i];
          if (WHITESPACE.test(ch)) continue;
          text += ch;
          chars.push({ item: node, offset: offset + i, code });
        }
        offset += op.insert.length;
      }
      return;
    }
    if (node instanceof Y.XmlElement) {
      const inCode = code || node.nodeName === 'codeBlock';
      for (let i = 0; i < node.length; i++) visit(node.get(i), inCode);
    }
  };
  for (let i = 0; i < fragment.length; i++) visit(fragment.get(i), false);

  const batchIds = new Set(anchors.map((anchor) => anchor.commentId));
  const used = new Set(
    existing
      .filter((mark) => !batchIds.has(mark.commentId))
      .map((mark) => mark.start),
  );
  const ranges: Array<{ start: number; end: number; anchor: InlineCommentAnchor }> =
    [];
  const unmatched: string[] = [];

  for (const anchor of anchors) {
    const target = stripWhitespace(anchor.text);
    if (!target) {
      unmatched.push(anchor.commentId);
      continue;
    }
    const prefix = stripWhitespace(anchor.prefix);
    const suffix = stripWhitespace(anchor.suffix);
    let best = -1;
    let bestScore = -Infinity;
    for (
      let i = text.indexOf(target);
      i !== -1;
      i = text.indexOf(target, i + 1)
    ) {
      if (chars[i].code) continue;
      const end = i + target.length;
      const score =
        commonSuffix(text.slice(Math.max(0, i - prefix.length), i), prefix) +
        commonPrefix(text.slice(end, end + suffix.length), suffix) -
        (used.has(i) ? USED_PENALTY : 0);
      if (score > bestScore) {
        best = i;
        bestScore = score;
      }
    }
    if (best < 0) {
      unmatched.push(anchor.commentId);
      continue;
    }
    used.add(best);
    ranges.push({ start: best, end: best + target.length, anchor });
  }

  if (write) {
    for (const mark of existing) {
      if (batchIds.has(mark.commentId)) {
        mark.item.format(mark.offset, mark.length, { comment: null });
      }
    }
    // Longer ranges first so nested (shorter) comments stay visible on top.
    const ordered = [...ranges].sort(
      (a, b) => b.end - b.start - (a.end - a.start),
    );
    for (const { start, end, anchor } of ordered) {
      const attrs = {
        comment: { commentId: anchor.commentId, resolved: anchor.resolved },
      };
      const flush = (first: CharRef, last: CharRef) => {
        if (first.code) return;
        first.item.format(first.offset, last.offset - first.offset + 1, attrs);
      };
      let runStart = chars[start];
      let previous = runStart;
      for (let k = start + 1; k < end; k++) {
        const current = chars[k];
        if (current.item !== previous.item) {
          flush(runStart, previous);
          runStart = current;
        }
        previous = current;
      }
      flush(runStart, previous);
    }
  }

  return { highlighted: ranges.length, unmatched };
}
