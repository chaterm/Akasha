import {
  ChangeSet,
  simplifyChanges,
  type TokenEncoder,
} from '@tiptap/pm/changeset';
import { Node, Schema } from '@tiptap/pm/model';
import { recreateTransform } from '../recreate-transform';

export const HISTORY_DIFF_ALGORITHM_VERSION = 'prosemirror-diff-v2';
export const HISTORY_DIFF_SCHEMA_VERSION = 'akasha-editor-v1';

const SPECIAL_NODE_TYPES = new Set([
  'image',
  'attachment',
  'video',
  'excalidraw',
  'drawio',
  'mermaid',
  'mathBlock',
  'mathInline',
  'table',
  'details',
  'callout',
]);

// ProseMirror normally compares leaf nodes by type only. Replacing an
// attachment in the same row would otherwise produce an empty change set.
const historyTokens: TokenEncoder<string | number> = {
  encodeCharacter: (char) => char,
  encodeNodeStart: (node) => {
    if (node.type.name !== 'attachment') return node.type.name;
    const { attachmentId, url, name, size } = node.attrs;
    return JSON.stringify([attachmentId || url, name, String(size ?? '')]);
  },
  encodeNodeEnd: (node) => '/' + node.type.name,
  compareTokens: (a, b) => a === b,
};

export interface HistoryDiffChange {
  fromA: number;
  toA: number;
  fromB: number;
  toB: number;
  deletedText: string;
  addedSpecialNode: { pos: number; nodeEnd: number } | null;
  deletedSpecialNode: { nodeJSON: unknown } | null;
  addedSpecialNodes?: { pos: number; nodeEnd: number }[];
  deletedSpecialNodes?: { nodeJSON: unknown }[];
}

export interface HistoryDiffResult {
  changes: HistoryDiffChange[];
  addedCount: number;
  deletedCount: number;
}

// Treat a list moved into a details block as the same set of files. Match
// occurrences only within changed ranges so duplicate rows retain their positions.
function fileRows(doc: Node, ranges: [number, number][]) {
  const containers = new Set<number>();
  const rows = new Map<number, string | number>();
  for (const [from, to] of ranges) {
    if (from === to) continue;
    doc.nodesBetween(from, to, (node, pos, parent) => {
      if (node.type.name !== 'attachment' || parent?.type.name !== 'fileList')
        return;
      rows.set(pos, historyTokens.encodeNodeStart(node));
      const resolved = doc.resolve(pos);
      for (let depth = resolved.depth; depth > 0; depth--) {
        containers.add(resolved.before(depth));
      }
    });
  }
  return { containers, rows, matched: new Set<number>() };
}

function matchFileRows(
  before: ReturnType<typeof fileRows>,
  after: ReturnType<typeof fileRows>,
) {
  const available = new Map<string | number, number[]>();
  for (const [pos, key] of before.rows) {
    const positions = available.get(key) ?? [];
    positions.push(pos);
    available.set(key, positions);
  }
  for (const [pos, key] of after.rows) {
    const oldPos = available.get(key)?.pop();
    if (oldPos === undefined) continue;
    before.matched.add(oldPos);
    after.matched.add(pos);
  }
}

function changedParts(
  doc: Node,
  from: number,
  to: number,
  files: ReturnType<typeof fileRows>,
) {
  const nodes: { node: Node; pos: number }[] = [];
  const text: { from: number; to: number; text: string }[] = [];
  if (from < to)
    doc.nodesBetween(from, to, (node, pos) => {
      if (files.matched.has(pos)) return false;
      if (node.isText) {
        const start = Math.max(from, pos);
        const end = Math.min(to, pos + node.nodeSize);
        const part = node.text!.slice(start - pos, end - pos);
        const prev = text[text.length - 1];
        if (prev && prev.to === start) {
          prev.to = end;
          prev.text += part;
        } else text.push({ from: start, to: end, text: part });
        return;
      }
      if (files.containers.has(pos)) return;
      if (
        SPECIAL_NODE_TYPES.has(node.type.name) &&
        from <= pos &&
        to >= pos + node.nodeSize
      ) {
        nodes.push({ node, pos });
        return false;
      }
    });
  return { nodes, text };
}

export function createHistoryDiff(
  schema: Schema,
  previousContent: unknown,
  content: unknown,
): HistoryDiffResult {
  const oldContent = Node.fromJSON(schema, previousContent);
  const newContent = Node.fromJSON(schema, content);
  const tr = recreateTransform(oldContent, newContent, {
    complexSteps: false,
    wordDiffs: true,
    simplifyDiff: true,
  });
  const changeSet = ChangeSet.create(
    oldContent,
    undefined,
    historyTokens,
  ).addSteps(tr.doc, tr.mapping.maps, []);
  const changes = simplifyChanges(changeSet.changes, newContent);
  const before = fileRows(
    oldContent,
    changes.map((c) => [c.fromA, c.toA]),
  );
  const after = fileRows(
    newContent,
    changes.map((c) => [c.fromB, c.toB]),
  );
  matchFileRows(before, after);
  const result: HistoryDiffChange[] = [];
  let addedCount = 0;
  let deletedCount = 0;

  for (const change of changes) {
    const added = changedParts(newContent, change.fromB, change.toB, after);
    const deleted = changedParts(oldContent, change.fromA, change.toA, before);
    const addedSpecialNodes = added.nodes.map(({ pos, node }) => ({
      pos,
      nodeEnd: pos + node.nodeSize,
    }));
    const deletedSpecialNodes = deleted.nodes.map(({ node }) => ({
      nodeJSON: node.toJSON(),
    }));
    // Keep the original wire format while separating text from file rows in
    // mixed ranges. A bare open/close token has no visible navigation target.
    if (added.text.length || deleted.text.length) {
      const deletedText = deleted.text.map(({ text }) => text).join('\n');
      const ranges = added.text.length
        ? added.text
        : [{ from: change.fromB, to: change.fromB }];
      for (const [index, range] of ranges.entries()) {
        const removed = index === 0 ? deletedText : '';
        if (removed) deletedCount++;
        if (range.from < range.to) addedCount++;
        result.push({
          fromA: change.fromA,
          toA: removed ? change.toA : change.fromA,
          fromB: range.from,
          toB: range.to,
          deletedText: removed,
          addedSpecialNode: null,
          deletedSpecialNode: null,
        });
      }
    }
    if (!addedSpecialNodes.length && !deletedSpecialNodes.length) continue;
    addedCount += addedSpecialNodes.length;
    deletedCount += deletedSpecialNodes.length;
    result.push({
      fromA: change.fromA,
      toA: deletedSpecialNodes.length ? change.toA : change.fromA,
      fromB: change.fromB,
      toB: addedSpecialNodes.length ? change.toB : change.fromB,
      deletedText: '',
      addedSpecialNode: addedSpecialNodes[0] ?? null,
      deletedSpecialNode: deletedSpecialNodes[0] ?? null,
      addedSpecialNodes,
      deletedSpecialNodes,
    });
  }

  return { changes: result, addedCount, deletedCount };
}
