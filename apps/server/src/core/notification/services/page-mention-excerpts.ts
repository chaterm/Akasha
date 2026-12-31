import type { JSONContent } from '@tiptap/core';
import type { ExcerptPart } from '@akasha/transactional/emails/page-mention-email';
import {
  excerptMarks,
  inlineText,
  listMarker,
  mentionLabel,
} from './excerpt-utils';

const SIDE_LIMIT = 80;

function contextSide(nodes: JSONContent[], anchor: number, step: -1 | 1) {
  const parts: ExcerptPart[] = [];
  let remaining = SIDE_LIMIT;
  for (let i = anchor + step; nodes[i]; i += step) {
    const node = nodes[i];
    const text = inlineText(node, ' ');
    const chars = Array.from(
      step < 0
        ? text.slice(-2 * remaining - 2)
        : text.slice(0, 2 * remaining + 2),
    );
    const length = Math.min(remaining, chars.length);
    if (length) {
      parts.push({
        text: (step < 0 ? chars.slice(-length) : chars.slice(0, length)).join(
          '',
        ),
        marks: excerptMarks(node.marks),
      });
      remaining -= length;
    }
    if (chars.length > length) {
      parts.push({ text: '…' });
      break;
    }
  }
  return step < 0 ? parts.reverse() : parts;
}

export function pageMentionExcerpts(
  content: unknown,
  mentions: { mentionId: string; userId: string }[],
): Map<string, ExcerptPart[]> {
  const targets = new Map(mentions.map((m) => [m.mentionId, m.userId]));
  const excerpts = new Map<string, ExcerptPart[]>();
  const seen = new Set<string>();

  function visit(block: JSONContent, prefix = '') {
    const nodes = block?.content;
    if (!Array.isArray(nodes)) return;
    if (block.type !== 'paragraph' && block.type !== 'heading') {
      nodes.forEach((child, index) => {
        const marker = listMarker(block.type, block.attrs, index);
        visit(
          child,
          marker || (block.type === 'listItem' && !index ? prefix : ''),
        );
      });
      return;
    }

    nodes.forEach((node, index) => {
      const attrs = node?.attrs;
      if (
        node?.type !== 'mention' ||
        attrs?.entityType !== 'user' ||
        !targets.has(attrs.id)
      )
        return;
      if (seen.has(attrs.id)) {
        excerpts.delete(attrs.id);
        return;
      }
      seen.add(attrs.id);
      if (targets.get(attrs.id) !== attrs.entityId) return;
      const before = contextSide(nodes, index, -1);
      const after = contextSide(nodes, index, 1);
      if (![...before, ...after].some((part) => part.text.trim())) return;
      excerpts.set(attrs.id, [
        ...(prefix ? [{ text: prefix }] : []),
        ...before,
        {
          text: mentionLabel(attrs.label),
          recipient: true,
        },
        ...after,
      ]);
    });
  }

  visit(content as JSONContent);
  return excerpts;
}

export function pageMentionSectionTitles(
  content: unknown,
  mentions: { mentionId: string; userId: string }[],
): Map<string, string> {
  const targets = new Map(mentions.map((m) => [m.mentionId, m.userId]));
  const titles = new Map<string, string>();
  const seen = new Set<string>();
  let heading = '';

  const visit = (block: JSONContent) => {
    const nodes = block?.content;
    if (!Array.isArray(nodes)) return;
    if (block.type === 'heading') {
      heading = nodes
        .map((node) => inlineText(node, ' '))
        .join('')
        .trim()
        .slice(0, 80);
      return;
    }
    for (const node of nodes) {
      if (node?.type === 'mention' && targets.has(node.attrs?.id)) {
        const mentionId = node.attrs.id;
        if (seen.has(mentionId)) {
          titles.delete(mentionId);
        } else {
          seen.add(mentionId);
          if (targets.get(mentionId) === node.attrs?.entityId && heading) {
            titles.set(mentionId, heading);
          }
        }
      }
      if (Array.isArray(node?.content)) {
        const isContainer =
          node.type !== 'paragraph' && node.type !== 'heading';
        if (isContainer) {
          const outerHeading = heading;
          visit(node);
          heading = outerHeading;
        } else {
          visit(node);
        }
      }
    }
  };

  visit(content as JSONContent);
  return titles;
}
