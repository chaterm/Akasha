import { BadRequestException } from '@nestjs/common';
import type { JSONContent } from '@tiptap/core';
import { getSchema } from '@tiptap/core';
import { Node, type Schema } from '@tiptap/pm/model';
import {
  MAX_NESTING_DEPTH,
  findNestingLimitViolation,
  findNestingLimitViolationInJSON,
  findStructuralViolation,
  findStructuralViolationInJSON,
} from '@docmost/editor-ext';
import { tiptapExtensions } from './collaboration.util';

export const CONTENT_MAX_BYTES = 1_000_000;
export const CONTENT_MAX_NODES = 200_000;
export const CONTENT_MAX_DEPTH = 100;

export type NormalizeEditorOptions = {
  allowNestingViolation?: boolean;
  allowStructuralViolation?: boolean;
};

let cachedSchema: Schema | null = null;

function editorSchema(): Schema {
  if (!cachedSchema) cachedSchema = getSchema(tiptapExtensions);
  return cachedSchema;
}

function parseStoredContent(content: unknown): unknown {
  if (typeof content !== 'string') return content;
  try {
    return JSON.parse(content);
  } catch {
    return null;
  }
}

export function legacyNormalizeOptions(
  existingContent: unknown,
): NormalizeEditorOptions {
  const parsed = parseStoredContent(existingContent);
  if (!parsed) return {};
  return {
    allowNestingViolation: findNestingLimitViolationInJSON(parsed) !== null,
    allowStructuralViolation: findStructuralViolationInJSON(parsed) !== null,
  };
}

export function invalidContent(path: string, message?: string) {
  return new BadRequestException({
    code: 'INVALID_CONTENT',
    message: message ?? 'Content would lose data or violates the editor schema',
    details: { path },
  });
}

function assertBounded(raw: unknown, path: string): void {
  let count = 0;
  const walk = (value: any, depth: number) => {
    if (++count > CONTENT_MAX_NODES || depth > CONTENT_MAX_DEPTH) {
      throw invalidContent(path);
    }
    if (value && typeof value === 'object') {
      Object.values(value).forEach((child) => walk(child, depth + 1));
    }
  };
  walk(raw, 0);
}

function assertPreserved(before: any, after: any, path: string, key?: string) {
  if (Array.isArray(before)) {
    if (
      !before.length &&
      after === undefined &&
      (key === 'content' || key === 'marks')
    ) {
      return;
    }
    if (!Array.isArray(after) || before.length !== after.length) {
      throw invalidContent(path);
    }
    const sortMarks = (marks: any[]) =>
      [...marks].sort((a, b) => String(a.type).localeCompare(String(b.type)));
    const left = key === 'marks' ? sortMarks(before) : before;
    const right = key === 'marks' ? sortMarks(after) : after;
    left.forEach((value, index) =>
      assertPreserved(value, right[index], `${path}[${index}]`),
    );
  } else if (before && typeof before === 'object') {
    if (key === 'attrs' && !Object.keys(before).length && after === undefined) {
      return;
    }
    if (!after || typeof after !== 'object' || Array.isArray(after)) {
      throw invalidContent(path);
    }
    for (const field of Object.keys(before)) {
      assertPreserved(before[field], after[field], `${path}.${field}`, field);
    }
  } else if (before !== after) {
    throw invalidContent(path);
  }
}

export function normalizeEditorNode(
  raw: JSONContent,
  path = '$',
  options: NormalizeEditorOptions = {},
): JSONContent {
  try {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !raw.type) {
      throw invalidContent(path);
    }
    if (Buffer.byteLength(JSON.stringify(raw)) > CONTENT_MAX_BYTES) {
      throw invalidContent(path);
    }
    assertBounded(raw, path);
    const schema = editorSchema();
    if (!schema.nodes[raw.type]) {
      throw invalidContent(path, `Unknown node type: ${raw.type}`);
    }
    const node = Node.fromJSON(schema, JSON.parse(JSON.stringify(raw)));
    const nestingViolation = findNestingLimitViolation(node);
    if (nestingViolation && !options.allowNestingViolation) {
      throw invalidContent(
        `${path}${nestingViolation.path.slice(1)}`,
        `Nested ${nestingViolation.kind} depth cannot exceed ${MAX_NESTING_DEPTH}`,
      );
    }
    const structuralViolation = findStructuralViolation(node);
    if (structuralViolation && !options.allowStructuralViolation) {
      throw invalidContent(
        `${path}${structuralViolation.path.slice(1)}`,
        `Invalid ${structuralViolation.kind} under ${structuralViolation.parentType}`,
      );
    }
    node.check();
    const normalized = node.toJSON();
    assertPreserved(raw, normalized, path);
    return normalized;
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw invalidContent(path);
  }
}

export function normalizeEditorDocument(
  raw: unknown,
  options: NormalizeEditorOptions = {},
): JSONContent {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    (raw as JSONContent).type !== 'doc'
  ) {
    throw invalidContent('$');
  }
  return normalizeEditorNode(raw as JSONContent, '$', options);
}
