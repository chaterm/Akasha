import type { Node as PMNode, ResolvedPos } from '@tiptap/pm/model';

export const MAX_NESTING_DEPTH = 3;

export const NESTING_CONTAINER_NODE_TYPES = new Set([
  'callout',
  'panel',
  'columns',
  'transclusionSource',
]);

export const PAGE_LEVEL_NODE_TYPES = new Set(['subpages', 'toc', 'fileList']);

export const PAGE_LEVEL_BLOCK_PARENT_TYPES = new Set(['doc', 'detailsContent']);

export type NestingLimitKind = 'container' | 'table';

export type StructuralViolationKind =
  | 'page-level-placement'
  | 'callout-nesting';

export type StructuralViolation = {
  kind: StructuralViolationKind;
  nodeType: string;
  path: string;
  parentType: string;
};

export type NestingLimitViolation = {
  kind: NestingLimitKind;
  depth: number;
  path: string;
};

type NestingDepth = {
  containerDepth: number;
  tableDepth: number;
};

const ROOT_DEPTH: NestingDepth = { containerDepth: 0, tableDepth: 0 };

function structuralViolationAt(
  type: string,
  parentType: string | null,
  path: string,
): StructuralViolation | null {
  if (parentType === null) return null;
  if (
    PAGE_LEVEL_NODE_TYPES.has(type) &&
    !PAGE_LEVEL_BLOCK_PARENT_TYPES.has(parentType)
  ) {
    return {
      kind: 'page-level-placement',
      nodeType: type,
      path,
      parentType: parentType || 'unknown',
    };
  }
  if (type === 'callout' && parentType === 'callout') {
    return {
      kind: 'callout-nesting',
      nodeType: type,
      path,
      parentType,
    };
  }
  return null;
}

function nextNestingDepth(type: string, depth: NestingDepth): NestingDepth {
  return {
    containerDepth: NESTING_CONTAINER_NODE_TYPES.has(type)
      ? depth.containerDepth + 1
      : depth.containerDepth,
    tableDepth: type === 'table' ? depth.tableDepth + 1 : depth.tableDepth,
  };
}

function nestingViolationAt(
  type: string,
  depth: NestingDepth,
  path: string,
): NestingLimitViolation | null {
  if (depth.containerDepth > MAX_NESTING_DEPTH) {
    return { kind: 'container', depth: depth.containerDepth, path };
  }
  if (depth.tableDepth > MAX_NESTING_DEPTH) {
    return { kind: 'table', depth: depth.tableDepth, path };
  }
  return null;
}

export function exceedsNestingLimitAt(
  position: ResolvedPos,
  nodeTypeName: string,
): boolean {
  let depth = ROOT_DEPTH;
  for (let level = 0; level <= position.depth; level += 1) {
    depth = nextNestingDepth(position.node(level).type.name, depth);
  }
  depth = nextNestingDepth(nodeTypeName, depth);
  return (
    depth.containerDepth > MAX_NESTING_DEPTH ||
    depth.tableDepth > MAX_NESTING_DEPTH
  );
}

export function findNestingLimitViolation(
  root: PMNode,
): NestingLimitViolation | null {
  const visit = (
    node: PMNode,
    path: string,
    depth: NestingDepth,
  ): NestingLimitViolation | null => {
    const nextDepth = nextNestingDepth(node.type.name, depth);
    const violation = nestingViolationAt(node.type.name, nextDepth, path);
    if (violation) return violation;

    for (let index = 0; index < node.childCount; index += 1) {
      const childViolation = visit(
        node.child(index),
        `${path}.content[${index}]`,
        nextDepth,
      );
      if (childViolation) return childViolation;
    }
    return null;
  };

  return visit(root, '$', ROOT_DEPTH);
}

export function isWithinNestingLimits(root: PMNode): boolean {
  return findNestingLimitViolation(root) === null;
}

export function findStructuralViolation(
  root: PMNode,
): StructuralViolation | null {
  const visit = (
    node: PMNode,
    path: string,
    parentType: string | null,
  ): StructuralViolation | null => {
    const violation = structuralViolationAt(node.type.name, parentType, path);
    if (violation) return violation;

    for (let index = 0; index < node.childCount; index += 1) {
      const childViolation = visit(
        node.child(index),
        `${path}.content[${index}]`,
        node.type.name,
      );
      if (childViolation) return childViolation;
    }
    return null;
  };

  return visit(root, '$', null);
}

type JSONNode = {
  type?: unknown;
  content?: unknown;
};

function asJSONNode(value: unknown): JSONNode | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as JSONNode;
}

function jsonNodeType(node: JSONNode): string {
  return typeof node.type === 'string' ? node.type : '';
}

function jsonNodeContent(node: JSONNode): unknown[] {
  return Array.isArray(node.content) ? node.content : [];
}

export function findNestingLimitViolationInJSON(
  root: unknown,
): NestingLimitViolation | null {
  const visit = (
    value: unknown,
    path: string,
    depth: NestingDepth,
  ): NestingLimitViolation | null => {
    const node = asJSONNode(value);
    if (!node) return null;

    const type = jsonNodeType(node);
    const nextDepth = nextNestingDepth(type, depth);
    const violation = nestingViolationAt(type, nextDepth, path);
    if (violation) return violation;

    const content = jsonNodeContent(node);
    for (let index = 0; index < content.length; index += 1) {
      const childViolation = visit(
        content[index],
        `${path}.content[${index}]`,
        nextDepth,
      );
      if (childViolation) return childViolation;
    }
    return null;
  };

  return visit(root, '$', ROOT_DEPTH);
}

export function findStructuralViolationInJSON(
  root: unknown,
): StructuralViolation | null {
  const visit = (
    value: unknown,
    path: string,
    parentType: string | null,
  ): StructuralViolation | null => {
    const node = asJSONNode(value);
    if (!node) return null;

    const type = jsonNodeType(node);
    const violation = structuralViolationAt(type, parentType, path);
    if (violation) return violation;

    const content = jsonNodeContent(node);
    for (let index = 0; index < content.length; index += 1) {
      const childViolation = visit(
        content[index],
        `${path}.content[${index}]`,
        type,
      );
      if (childViolation) return childViolation;
    }
    return null;
  };

  return visit(root, '$', null);
}
