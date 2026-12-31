import type { JSONContent } from '@tiptap/core';
import type { ExcerptPart } from '@akasha/transactional/emails/page-mention-email';

const SIDE_LIMIT = 80;

// Only take visible inline content. Never copy HTML, URLs or custom styles.
function inlineText(node: JSONContent): string {
  if (node.type === 'text' && typeof node.text === 'string') return node.text;
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'mention' && typeof node.attrs?.label === 'string') {
    return `${node.attrs.entityType === 'user' ? '@' : ''}${node.attrs.label}`;
  }
  return ' ';
}

function contextSide(nodes: JSONContent[], anchor: number, step: -1 | 1) {
  const parts: ExcerptPart[] = [];
  let remaining = SIDE_LIMIT;
  for (let i = anchor + step; nodes[i]; i += step) {
    const node = nodes[i];
    const text = inlineText(node);
    // Bound work even when a single text node contains a very long paragraph.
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
        marks: node.marks?.map((mark) => mark.type),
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
        let marker = '';
        if (block.type === 'orderedList')
          marker = `${(Number(block.attrs?.start) || 1) + index}. `;
        if (block.type === 'bulletList') marker = '• ';
        if (block.type === 'taskItem')
          marker = block.attrs?.checked ? '☑ ' : '☐ ';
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
      // A queued mention can disappear, change recipient or become ambiguous.
      if (seen.has(attrs.id)) {
        excerpts.delete(attrs.id);
        return;
      }
      seen.add(attrs.id);
      if (targets.get(attrs.id) !== attrs.entityId) return;
      const before = contextSide(nodes, index, -1);
      const after = contextSide(nodes, index, 1);
      if (![...before, ...after].some((part) => part.text.trim())) return;
      const label = typeof attrs.label === 'string' ? attrs.label.trim() : '';
      excerpts.set(attrs.id, [
        ...(prefix ? [{ text: prefix }] : []),
        ...before,
        {
          text: `@${Array.from(label || 'you')
            .slice(0, 40)
            .join('')}`,
          recipient: true,
        },
        ...after,
      ]);
    });
  }

  visit(content as JSONContent);
  return excerpts;
}
