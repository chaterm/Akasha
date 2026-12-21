import { SaxesParser } from 'saxes';

export const MAX_CONFLUENCE_XML_BYTES = 256 * 1024 * 1024;
const ID = /^[1-9]\d{0,19}$/;
const TARGETS = new Set([
  'Space',
  'Page',
  'BodyContent',
  'Attachment',
  'ConfluenceUserImpl',
]);

type Node = {
  tag: string;
  name?: string;
  cls?: string;
  text: string;
  children: Node[];
};
export type SourceUser = {
  key: string;
  name: string | null;
  email: string | null;
};
export type SourceRevision = {
  objectId: string;
  pageId: string;
  version: number;
  title: string;
  date: Date;
  body: string | undefined;
  modifier: SourceUser | null;
};
export type SourceAttachment = {
  pageId: string;
  mainId: string;
  version: number;
  fileName: string;
  date: Date;
  historical: boolean;
  canResolveByName: boolean;
  relativePath: string;
  creator: SourceUser | null;
};

export function parseConfluenceXml(bytes: Uint8Array) {
  if (bytes.byteLength > MAX_CONFLUENCE_XML_BYTES)
    throw new Error('entities.xml exceeds 256 MiB');
  const parser = new SaxesParser();
  const records = new Map<string, Map<string, Node>>();
  const stack: Array<Node | null> = [];
  let elements = 0;
  parser.on('error', () => {
    throw new Error('Malformed Confluence entities.xml');
  });
  parser.on('doctype', () => {
    throw new Error('XML document type declarations are not allowed');
  });
  parser.on('opentag', ({ name: tag, attributes }) => {
    if (++elements > 3_000_000 || stack.length >= 256)
      throw new Error('entities.xml is too complex');
    const depth = stack.length;
    if (!depth && tag !== 'hibernate-generic')
      throw new Error('Not a Confluence space XML export');
    const keep =
      depth === 1
        ? tag === 'object' && TARGETS.has(attributes.class)
        : depth > 1 && !!stack[depth - 1];
    stack.push(
      keep
        ? {
            tag,
            name: attributes.name,
            cls: attributes.class,
            text: '',
            children: [],
          }
        : null,
    );
  });
  const append = (text: string) => {
    const node = stack[stack.length - 1];
    if (node) node.text += text;
  };
  parser.on('text', append);
  parser.on('cdata', append);
  parser.on('closetag', () => {
    const node = stack.pop();
    if (!node) return;
    if (stack.length > 1) {
      stack[stack.length - 1].children.push(node);
      return;
    }
    const isUser = node.cls === 'ConfluenceUserImpl';
    const id = isUser
      ? child(node, 'id', 'key')?.text.trim()
      : child(node, 'id', 'id')?.text.trim();
    if (isUser ? !id || id.length > 255 : !ID.test(id ?? ''))
      throw new Error('Invalid source object ID');
    const group = records.get(node.cls) ?? new Map();
    if (group.has(id)) throw new Error('Duplicate source object ID');
    group.set(id, node);
    records.set(node.cls, group);
  });
  parser.write(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).close();

  const spaces = records.get('Space');
  const [spaceId, space] = spaces?.entries().next().value ?? [];
  const spaceKey = space && prop(space, 'key')?.trim();
  if (spaces?.size !== 1 || !spaceKey || spaceKey.length > 255)
    throw new Error('Expected exactly one Confluence space');
  const pages = records.get('Page') ?? new Map<string, Node>();
  const pageIds = new Set(
    [...pages]
      .filter(
        ([, node]) =>
          current(node) &&
          !ref(node, 'originalVersion') &&
          ref(node, 'space') === spaceId,
      )
      .map(([id]) => id),
  );
  if (!pageIds.size)
    throw new Error('No published pages found in Confluence XML');
  const users = new Map<string, SourceUser>();
  for (const [key, node] of records.get('ConfluenceUserImpl') ?? []) {
    const name = prop(node, 'name')?.trim() || null;
    const email = prop(node, 'email')?.trim().toLowerCase() || null;
    users.set(key, { key, name, email });
  }
  const user = (node: Node, name: string) => {
    const key = ref(node, name);
    return (key && users.get(key)) || null;
  };
  const bodyByPage = new Map<string, string>();
  for (const node of records.get('BodyContent')?.values() ?? []) {
    const owner = child(node, 'property', 'content');
    const id = ref(node, 'content');
    const body = prop(node, 'body');
    if (owner?.cls === 'Page' && id && body !== undefined) {
      if (bodyByPage.has(id))
        throw new Error('Multiple bodies for a Confluence revision');
      bodyByPage.set(id, body);
    }
  }
  const revisions: SourceRevision[] = [];
  let drafts = 0;
  for (const [objectId, node] of pages) {
    const pageId = ref(node, 'originalVersion');
    if (!pageId || !pageIds.has(pageId)) continue;
    if (prop(node, 'contentStatus') === 'draft') {
      drafts++;
      continue;
    }
    if (!current(node)) continue;
    revisions.push({
      objectId,
      pageId,
      version: getVersion(node),
      title: prop(node, 'title') ?? '',
      date: getDate(node),
      body: bodyByPage.get(objectId),
      modifier: user(node, 'lastModifier'),
    });
  }
  const attachments: SourceAttachment[] = [];
  const attachmentNodes = records.get('Attachment') ?? new Map<string, Node>();
  let excludedAttachments = 0;
  for (const [id, node] of attachmentNodes) {
    const pageId = ref(node, 'containerContent');
    if (!pageIds.has(pageId)) continue;
    const base = ref(node, 'originalVersion');
    const source = base ? attachmentNodes.get(base) : node;
    if (!source || !current(node)) {
      excludedAttachments++;
      continue;
    }
    const mainId = base ?? id;
    if (ref(source, 'containerContent') !== pageId || !ID.test(mainId))
      throw new Error('Inconsistent Confluence attachment owner');
    const version = getVersion(node);
    attachments.push({
      pageId,
      mainId,
      version,
      fileName: prop(node, 'title') ?? '',
      date: getDate(node),
      historical: !!base,
      canResolveByName: current(source),
      relativePath: `attachments/${pageId}/${mainId}/${version}`,
      creator: user(node, 'creator'),
    });
  }
  if (
    new Set(attachments.map((a) => a.relativePath)).size !== attachments.length
  )
    throw new Error('Duplicate Confluence attachment version');
  if (
    new Set(revisions.map((r) => `${r.pageId}/${r.version}`)).size !==
    revisions.length
  )
    throw new Error('Duplicate Confluence page version');
  return {
    spaceId,
    spaceKey,
    pageIds,
    revisions,
    attachments,
    users,
    drafts,
    excludedAttachments,
  };
}

function child(node: Node, tag: string, name: string) {
  return node.children.find((x) => x.tag === tag && x.name === name);
}
function prop(node: Node, name: string) {
  return child(node, 'property', name)?.text;
}
function ref(node: Node, name: string) {
  return child(node, 'property', name)
    ?.children.find((x) => x.tag === 'id')
    ?.text.trim();
}
function current(node: Node) {
  return prop(node, 'contentStatus') === 'current';
}
function getVersion(node: Node) {
  const v = Number(prop(node, 'version'));
  if (!Number.isInteger(v) || v <= 0 || v > 0x7fffffff)
    throw new Error('Invalid Confluence version number');
  return v;
}
function getDate(node: Node) {
  const value = prop(node, 'lastModificationDate')?.trim();
  if (
    !value ||
    !/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:?\d{2})?$/.test(
      value,
    )
  )
    throw new Error('Invalid Confluence revision timestamp');
  // Legacy Hibernate exports serialize UTC timestamps without a zone suffix.
  const date = new Date(
    value.replace(' ', 'T') +
      (/(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ? '' : 'Z'),
  );
  if (!Number.isFinite(date.getTime()) || date.getTime() < 0)
    throw new Error('Invalid Confluence revision timestamp');
  return date;
}
