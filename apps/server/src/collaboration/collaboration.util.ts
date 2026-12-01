import { StarterKit } from '@tiptap/starter-kit';
import { TextAlign } from '@tiptap/extension-text-align';
import { Superscript } from '@tiptap/extension-superscript';
import SubScript from '@tiptap/extension-subscript';
import { Typography } from '@tiptap/extension-typography';
import { TextStyle } from '@tiptap/extension-text-style';
import { Color } from '@tiptap/extension-color';
import { Youtube } from '@tiptap/extension-youtube';
import { TaskList, TaskItem } from '@tiptap/extension-list';
import {
  Heading,
  Callout,
  Comment,
  CustomCodeBlock,
  Details,
  DetailsContent,
  DetailsSummary,
  LinkExtension,
  MathBlock,
  MathInline,
  TableHeader,
  TableCell,
  TableRow,
  CustomTable,
  TiptapImage,
  TiptapVideo,
  TiptapAudio,
  TiptapPdf,
  PageBreak,
  TrailingNode,
  Attachment,
  Drawio,
  Excalidraw,
  Embed,
  Mention,
  Subpages,
  Highlight,
  Indent,
  UniqueID,
  Columns,
  Column,
  Status,
  macroNodes,
  addUniqueIdsToDoc,
  htmlToMarkdown,
  TransclusionSource,
  TransclusionReference,
  ADDRESSABLE_NODE_TYPES,
} from '@docmost/editor-ext';
import { generateText, getSchema, JSONContent } from '@tiptap/core';
import { generateHTML, generateJSON } from '../common/helpers/prosemirror/html';
import { Node, Schema } from '@tiptap/pm/model';
import * as Y from 'yjs';
import { Logger } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import {
  hasTableNode,
  serializeTableNode,
} from '../common/helpers/prosemirror/table-text';

export const tiptapExtensions = [
  StarterKit.configure({
    codeBlock: false,
    link: false,
    trailingNode: false,
    heading: false,
  }),
  Heading,
  UniqueID.configure({
    types: [...ADDRESSABLE_NODE_TYPES],
  }),
  Comment,
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  Indent,
  TaskList,
  TaskItem.configure({
    nested: true,
  }),
  LinkExtension,
  Superscript,
  SubScript,
  Highlight,
  Typography,
  TrailingNode,
  TextStyle,
  Color,
  MathInline,
  MathBlock,
  Details,
  DetailsContent,
  DetailsSummary,
  CustomTable,
  TableCell,
  TableRow,
  TableHeader,
  Youtube,
  TiptapImage,
  TiptapVideo,
  TiptapAudio,
  TiptapPdf,
  PageBreak,
  Callout,
  Attachment,
  CustomCodeBlock,
  Drawio,
  Excalidraw,
  Embed,
  Mention,
  Subpages,
  Columns,
  Column,
  Status,
  TransclusionSource,
  TransclusionReference,
  ...macroNodes,
] as any;

export function jsonToHtml(tiptapJson: any) {
  return generateHTML(tiptapJson, tiptapExtensions);
}

const logger = new Logger('CollaborationUtil');
const ADDRESSABLE_NODE_TYPES_SET = new Set<string>(ADDRESSABLE_NODE_TYPES);

export function htmlToJson(html: string) {
  const pmJson = generateJSON(html, tiptapExtensions);

  try {
    return addUniqueIdsToDoc(pmJson, tiptapExtensions);
  } catch (error) {
    logger.warn(
      { err: error },
      'Failed to add unique ids to doc, using document without unique ids',
    );
    return pmJson;
  }
}

export function jsonToText(tiptapJson: JSONContent) {
  if (hasTableNode(tiptapJson)) {
    const blocks = (tiptapJson.content ?? [])
      .filter((node) => node && typeof node === 'object')
      .map((node) =>
        node.type === 'table'
          ? serializeTableNode(node).join('\n')
          : generateText(
              { type: 'doc', content: [node] },
              tiptapExtensions,
            ).trim(),
      )
      .filter(Boolean);
    return blocks.join('\n\n');
  }
  return generateText(tiptapJson, tiptapExtensions);
}

export function jsonToNode(tiptapJson: JSONContent) {
  const schema = getSchema(tiptapExtensions);
  try {
    return Node.fromJSON(schema, tiptapJson);
  } catch (error) {
    if (
      error instanceof RangeError &&
      error.message.includes('Unknown node type')
    ) {
      logger.warn({ err: error }, 'Stripping unknown node types from document');
      const cleanedJson = stripUnknownNodes(tiptapJson, schema);
      return Node.fromJSON(schema, cleanedJson);
    }
    throw error;
  }
}

export function getPageId(documentName: string) {
  return documentName.split('.')[1];
}

export function isEmptyParagraphDoc(tiptapJson: JSONContent): boolean {
  if (!tiptapJson || tiptapJson.type !== 'doc') return false;
  const content = tiptapJson.content;
  if (!Array.isArray(content) || content.length !== 1) return false;
  const child = content[0];
  if (!child || child.type !== 'paragraph') return false;
  return (
    !child.content ||
    (Array.isArray(child.content) && child.content.length === 0)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeProsemirrorDoc(value: unknown): unknown {
  try {
    return jsonToNode(JSON.parse(JSON.stringify(value))).toJSON();
  } catch {
    return value;
  }
}

// idMode 'fill': 仅允许空 id 被补齐；'ignore': 完全忽略可寻址节点的 id
function isSameIgnoringIds(
  a: unknown,
  b: unknown,
  idMode: 'fill' | 'ignore',
): boolean {
  if (a === b) return true;

  if (Array.isArray(a) && Array.isArray(b)) {
    return (
      a.length === b.length &&
      a.every((item, index) => isSameIgnoringIds(item, b[index], idMode))
    );
  }

  if (!isRecord(a) || !isRecord(b)) return isDeepStrictEqual(a, b);

  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const addressable =
    typeof a.type === 'string' && ADDRESSABLE_NODE_TYPES_SET.has(a.type);
  for (const key of keys) {
    if (addressable && key === 'attrs') continue;
    if (!(key in a) || !(key in b)) return false;
    if (!isSameIgnoringIds(a[key], b[key], idMode)) return false;
  }
  if (!addressable) return true;

  const { id: aId, ...aAttrs } = isRecord(a.attrs) ? a.attrs : {};
  const { id: bId, ...bAttrs } = isRecord(b.attrs) ? b.attrs : {};
  if (!isDeepStrictEqual(aAttrs, bAttrs)) return false;
  return idMode === 'ignore' || !aId || aId === bId;
}

function isEmptyParagraph(node: unknown): boolean {
  return (
    isRecord(node) &&
    node.type === 'paragraph' &&
    (!Array.isArray(node.content) || node.content.length === 0)
  );
}

// 编辑器 TrailingNode 会在末节点不是段落时（含空文档）自动追加一个空段落
function stripAutomaticTrailingParagraph(
  oldDoc: Record<string, unknown>,
  newDoc: unknown,
): unknown {
  if (!isRecord(newDoc) || !Array.isArray(newDoc.content)) return newDoc;
  const oldContent = Array.isArray(oldDoc.content) ? oldDoc.content : [];
  const newContent = newDoc.content;
  const oldLast = oldContent[oldContent.length - 1];
  if (
    newContent.length === oldContent.length + 1 &&
    isEmptyParagraph(newContent[newContent.length - 1]) &&
    !(isRecord(oldLast) && oldLast.type === 'paragraph')
  ) {
    return { ...newDoc, content: newContent.slice(0, -1) };
  }
  return newDoc;
}

// 判断 newDoc 相对 oldDoc 是否只是编辑器打开时的自动规范化（补齐缺失的块 id、追加末尾空段落），而非用户编辑
export function isOnlyAutomaticIdFill(
  oldDoc: unknown,
  newDoc: unknown,
): boolean {
  const oldRecord = isRecord(oldDoc) ? oldDoc : { type: 'doc', content: [] };
  newDoc = stripAutomaticTrailingParagraph(oldRecord, newDoc);
  if (
    isRecord(newDoc) &&
    Array.isArray(newDoc.content) &&
    newDoc.content.length === 0
  ) {
    return !Array.isArray(oldRecord.content) || oldRecord.content.length === 0;
  }

  return isSameIgnoringIds(
    normalizeProsemirrorDoc(oldRecord),
    normalizeProsemirrorDoc(newDoc),
    'fill',
  );
}

// 忽略块 id 比较两份文档内容是否一致
export function isSameDocIgnoringIds(a: unknown, b: unknown): boolean {
  return isSameIgnoringIds(
    normalizeProsemirrorDoc(a),
    normalizeProsemirrorDoc(b),
    'ignore',
  );
}

function stripUnknownNodes(
  json: JSONContent,
  schema: Schema,
): JSONContent | null {
  if (!json || typeof json !== 'object') return json;

  if (json.content && Array.isArray(json.content)) {
    const newContent: JSONContent[] = [];
    for (const child of json.content) {
      const cleaned = stripUnknownNodes(child, schema);
      if (Array.isArray(cleaned)) {
        newContent.push(...cleaned);
      } else if (cleaned) {
        newContent.push(cleaned);
      }
    }
    json.content = newContent;
  }

  if (json.type && !schema.nodes[json.type]) {
    return (
      json.content && json.content.length > 0 ? json.content : null
    ) as any;
  }

  return json;
}

export function prosemirrorNodeToYElement(node: any): Y.XmlElement | Y.XmlText {
  if (node.type === 'text') {
    const ytext = new Y.XmlText();
    ytext.insert(0, node.text || '');
    if (node.marks?.length > 0) {
      const attrs: Record<string, any> = {};
      for (const mark of node.marks) {
        attrs[mark.type] = mark.attrs || true;
      }
      ytext.format(0, node.text?.length || 0, attrs);
    }
    return ytext;
  }

  const element = new Y.XmlElement(node.type);
  if (node.attrs) {
    for (const [key, value] of Object.entries(node.attrs)) {
      if (value !== null && value !== undefined) {
        element.setAttribute(key, value as any);
      }
    }
  }
  if (node.content?.length > 0) {
    const children = node.content.map(prosemirrorNodeToYElement);
    element.insert(0, children);
  }
  return element;
}

export function jsonToMarkdown(tiptapJson: any): string {
  const html = jsonToHtml(tiptapJson);
  return htmlToMarkdown(html);
}
