import { createHash } from 'node:crypto';

export function hashKnowledgeContent(content: string): string {
  return `sha256:${createHash('sha256').update(content).digest('hex')}`;
}

export function stableKnowledgeUuid(value: string): string {
  const hash = createHash('sha256').update(value).digest('hex');
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `4${hash.slice(13, 16)}`,
    ((parseInt(hash.slice(16, 18), 16) & 0x3f) | 0x80).toString(16) +
      hash.slice(18, 20),
    hash.slice(20, 32),
  ].join('-');
}
