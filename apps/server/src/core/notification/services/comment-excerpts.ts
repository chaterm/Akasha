import type { JSONContent } from '@tiptap/core';
import type { ExcerptPart } from '@akasha/transactional/partials/partials';
import {
  excerptMarks,
  inlineText,
  listMarker,
  mentionLabel,
} from './excerpt-utils';

const MAX_CHARS = 600;

export function commentTextExcerpt(
  content: unknown,
  recipientIds: string[] = [],
): ExcerptPart[] {
  const recipients = new Set(recipientIds);
  const parts: ExcerptPart[] = [];
  let remaining = MAX_CHARS;

  const push = (
    text: string,
    marks?: ExcerptPart['marks'],
    recipient?: boolean,
  ) => {
    if (!text || remaining <= 0) return;
    const chars = Array.from(text);
    const length = Math.min(remaining, chars.length);
    parts.push({
      text: chars.slice(0, length).join(''),
      ...(marks?.length ? { marks } : {}),
      ...(recipient ? { recipient: true } : {}),
    });
    remaining -= length;
    if (chars.length > length) parts.push({ text: '…' });
  };

  const visit = (node: JSONContent, prefix = ''): void => {
    if (!node || remaining <= 0) return;
    const type = node.type;
    if (type === 'paragraph' || type === 'heading') {
      if (prefix) push(prefix);
      for (const child of node.content ?? []) {
        if (remaining <= 0) break;
        if (child.type === 'mention' && child.attrs?.entityType === 'user') {
          push(
            mentionLabel(child.attrs.label),
            undefined,
            recipients.has(child.attrs.entityId),
          );
        } else {
          push(inlineText(child), excerptMarks(child.marks));
        }
      }
      push('\n');
      return;
    }
    if (
      type === 'bulletList' ||
      type === 'orderedList' ||
      type === 'taskList' ||
      type === 'taskItem' ||
      type === 'blockquote'
    ) {
      (node.content ?? []).forEach((child, index) => {
        visit(child, listMarker(type, node.attrs, index));
      });
      return;
    }
    if (type === 'codeBlock') {
      const text = (node.content ?? [])
        .map((child) => inlineText(child))
        .join('');
      if (text) push(text + '\n');
      return;
    }
    for (const child of node.content ?? []) visit(child, prefix);
  };

  visit(content as JSONContent);
  while (parts.length && parts[parts.length - 1].text === '\n') parts.pop();
  return parts;
}
