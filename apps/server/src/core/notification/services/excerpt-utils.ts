import type { JSONContent } from '@tiptap/core';
import type { ExcerptMark } from '@akasha/transactional/partials/partials';

const MAX_MENTION_LABEL_CHARS = 40;

const EXCERPT_MARKS: readonly ExcerptMark[] = [
  'bold',
  'italic',
  'underline',
  'strike',
  'code',
  'highlight',
];

export function inlineText(node: JSONContent, fallback = ''): string {
  if (node.type === 'text' && typeof node.text === 'string') return node.text;
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'mention' && typeof node.attrs?.label === 'string') {
    return `${node.attrs.entityType === 'user' ? '@' : ''}${node.attrs.label}`;
  }
  return fallback;
}

export function mentionLabel(label: unknown): string {
  const text = typeof label === 'string' ? label.trim() : '';
  return `@${Array.from(text || 'you')
    .slice(0, MAX_MENTION_LABEL_CHARS)
    .join('')}`;
}

export function listMarker(
  type: string | undefined,
  attrs: JSONContent['attrs'],
  index: number,
): string {
  if (type === 'bulletList') return '• ';
  if (type === 'orderedList') return `${(Number(attrs?.start) || 1) + index}. `;
  if (type === 'taskItem') return attrs?.checked ? '☑ ' : '☐ ';
  return '';
}

export function excerptMarks(
  marks?: ({ type?: string } | undefined)[],
): ExcerptMark[] | undefined {
  const result = (marks ?? [])
    .map((mark) => mark?.type)
    .filter(
      (type): type is ExcerptMark =>
        typeof type === 'string' &&
        (EXCERPT_MARKS as readonly string[]).includes(type),
    );
  return result.length ? result : undefined;
}
