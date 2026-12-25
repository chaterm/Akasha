import { load } from 'cheerio';
import type { Json } from '@akasha/db/types/db';

const safeTags = new Set(
  'p div span h1 h2 h3 h4 h5 h6 strong b em i u s del strike sub sup mark blockquote pre code ul ol li table thead tbody tfoot tr td th br hr a'.split(
    ' ',
  ),
);
const drop = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'template',
]);
const textStyles = new Map([
  ['color', /^(?:#[\da-f]{3,8}|rgba?\([\d., %]+\)|[a-z]+)$/i],
  ['text-align', /^(?:left|center|right|justify)$/i],
  ['font-weight', /^(?:bold|[6-9]00)$/i],
  ['font-style', /^italic$/i],
  ['text-decoration', /^(?:underline|line-through)$/i],
]);

function allowedTextStyle(style: string) {
  const allowed: string[] = [];
  for (const declaration of style.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;
    const name = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim();
    if (textStyles.get(name)?.test(value)) allowed.push(name + ': ' + value);
  }
  return allowed.join('; ');
}

const dynamicMacrosWithoutHistory = new Set([
  'livesearch',
  'create-from-template',
  'content-report-table',
  'toc',
  'children',
  'pagetree',
  'change-history',
  'include',
  'gallery',
]);
export type ArchivedFile = {
  id: string;
  url: string;
  name: string;
  mime: string;
  size: number;
  modifiedAt?: string;
  comment?: string;
};
export type HistoricalAttachmentResolver = ((
  filename: string,
  version?: string,
  samePage?: boolean,
) => ArchivedFile | undefined) & {
  list?: () => ArchivedFile[];
};

function renderHistoricalFileList(files: ArchivedFile[]) {
  return `<div data-type="fileList">${files
    .map(
      (file) =>
        `<div data-type="attachment" data-attachment-url="${escape(file.url)}" data-attachment-id="${escape(file.id)}" data-attachment-name="${escape(file.name)}" data-attachment-mime="${escape(file.mime)}" data-attachment-size="${file.size}"${file.modifiedAt ? ` data-attachment-modified-at="${escape(file.modifiedAt)}"` : ''}${file.comment ? ` data-attachment-comment="${escape(file.comment)}"` : ''}></div>`,
    )
    .join('')}</div>`;
}

type Node = ReturnType<
  ReturnType<ReturnType<typeof load>['root']>['contents']
>[number];

function escape(s: string) {
  return s.replace(
    /[&<>"']/g,
    (ch) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        ch
      ],
  );
}

// Some exports use HTML spaces for indentation even inside plain-text macros.
// Never decode markup or entity examples inside a code string.
function normalizeIndentation(text: string) {
  return text.replace(
    /^(?:[ \t\u00a0]|&(?:amp;)?nbsp(?:;|(?![\w=])))+/gm,
    (indent) => indent.replace(/\u00a0|&(?:amp;)?nbsp;?/g, ' '),
  );
}

function normalizeText(text: string) {
  return text
    .replace(/&nbsp(?:;|(?![\w=]))/g, '\u00a0')
    .replace(/&ldquo;/g, '“')
    .replace(/&rdquo;/g, '”');
}

// Confluence splits the inner CDATA terminator to keep the outer XML CDATA valid.
const splitCdataEnd = /\]\]\s+>(?=\s*<\/ac:plain-text(?:-link)?-body>)/gi;

export function hasLeakedConfluenceMarkup(content: Json): boolean {
  if (!content || typeof content !== 'object' || Array.isArray(content))
    return false;
  if (
    typeof content.text === 'string' &&
    content.text.search(splitCdataEnd) >= 0
  )
    return true;
  return (
    Array.isArray(content.content) &&
    content.content.some(hasLeakedConfluenceMarkup)
  );
}

// Repair only text nodes from earlier imports. Never parse saved text as HTML.
export function repairHistoricalEntities(node: Json, inCode = false): boolean {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
  if (node.type === 'text' && typeof node.text === 'string') {
    if (
      Array.isArray(node.marks) &&
      node.marks.some(
        (mark) =>
          mark &&
          typeof mark === 'object' &&
          !Array.isArray(mark) &&
          mark.type === 'code',
      )
    )
      return false;
    const text = inCode
      ? normalizeIndentation(node.text)
      : normalizeText(node.text);
    if (text === node.text) return false;
    node.text = text;
    return true;
  }
  let changed = false;
  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      if (repairHistoricalEntities(child, node.type === 'codeBlock'))
        changed = true;
    }
  }
  return changed;
}

export function confluenceStorageToHtml(
  body: string,
  resolve: HistoricalAttachmentResolver,
) {
  // Only unwrap a whole encoded document. Escaped examples inside real tags
  // must remain text, including in code blocks and CDATA.
  if (
    !body.includes('<') &&
    /^\s*&lt;(?:p|div|h[1-6]|table|ul|ol|ac:structured-macro)\b/i.test(body)
  ) {
    body = load(body, {}, false).root().text();
  }
  if (body.includes('<![CDATA[')) body = body.replace(splitCdataEnd, ']]>');
  // Use HTML entity and void-element rules, but keep Confluence's self-closing
  // references and CDATA instead of treating them as ordinary HTML.
  const $ = load(
    body,
    {
      xml: { xmlMode: false, recognizeSelfClosing: true, recognizeCDATA: true },
    },
    false,
  );
  // Never emit arbitrary source tags, data-* attributes or remote media.
  function render(node: Node, depth: number, inPre = false): string {
    if (depth > 80)
      throw new Error('Confluence page markup is too deeply nested');
    if (node.type === 'text') {
      if (inPre) return node.data;
      if (node.parent?.type === 'tag' && node.parent.name === 'code')
        return escape(node.data);
      return escape(normalizeText(node.data));
    }
    if (node.type === 'cdata')
      return node.children.map((x) => render(x, depth + 1, inPre)).join('');
    if (node.type !== 'tag' || drop.has(node.name)) return '';
    const tag = node.name;
    const el = $(node);
    const children = (plain = false) =>
      node.children.map((x) => render(x, depth + 1, plain)).join('');
    if (inPre) return tag === 'br' ? '\n' : children(true);
    const renderAttachment = (ref: typeof el, image: boolean) => {
      const name = ref.attr('ri:filename') || '';
      const file = resolve(
        name,
        ref.attr('ri:version-at-save') ?? ref.attr('ri:version'),
        !ref.children().length,
      );
      if (!file) return '';
      const url = escape(file.url);
      if (image && /^image\/(?:png|jpeg|gif|webp)$/.test(file.mime)) {
        return `<img src="${url}" alt="${escape(file.name)}" data-attachment-id="${file.id}">`;
      }
      return `<div data-type="attachment" data-attachment-url="${url}" data-attachment-id="${file.id}" data-attachment-name="${escape(file.name)}" data-attachment-mime="${escape(file.mime)}" data-attachment-size="${file.size}"></div>`;
    };
    if (tag === 'ri:attachment') return renderAttachment(el, false);
    if (tag === 'ac:image' || tag === 'ac:link') {
      const ref = el.children('ri\\:attachment').first();
      if (ref.length) return renderAttachment(ref, tag === 'ac:image');
      if (tag === 'ac:image') return '';
      const named = el.children('ri\\:page').first().attr('ri:content-title');
      const label = children().trim();
      return label || escape(named ?? '');
    }
    if (tag === 'ac:structured-macro') {
      const macro = el.attr('ac:name') || '';
      if (dynamicMacrosWithoutHistory.has(macro)) return '';
      if (macro === 'attachments') {
        return resolve.list ? renderHistoricalFileList(resolve.list()) : '';
      }
      const rich = el
        .children('ac\\:rich-text-body')
        .toArray()
        .map((x) => render(x, depth + 1))
        .join('');
      const plain = el.children('ac\\:plain-text-body').text();
      if (macro === 'expand') {
        if (!rich) return '';
        const title = macroParameter(el, 'title') || 'Details';
        return `<details open><summary>${escape(title)}</summary><div data-type="detailsContent">${rich}</div></details>`;
      }
      if (macro === 'status') {
        const title = macroParameter(el, 'title');
        if (!title) return '';
        const colour = macroParameter(el, 'colour').toLowerCase();
        const color =
          colour === 'green'
            ? 'green'
            : colour === 'red'
              ? 'red'
              : colour === 'blue'
                ? 'blue'
                : colour === 'grey' || colour === 'gray'
                  ? 'gray'
                  : colour === 'yellow'
                    ? 'yellow'
                    : 'gray';
        return `<span data-type="status" data-color="${color}">${escape(title)}</span>`;
      }
      if (macro === 'code' || macro === 'noformat')
        return `<pre><code>${escape(normalizeIndentation(plain))}</code></pre>`;
      if (macro === 'markdown')
        return plain ? `<pre><code>${escape(plain)}</code></pre>` : rich;
      const tone = {
        info: 'info',
        tip: 'success',
        note: 'warning',
        warning: 'danger',
      }[macro];
      if (tone)
        return `<div data-type="callout" data-callout-type="${tone}">${rich}</div>`;
      const file = el.find('ri\\:attachment').first();
      if (macro === 'view-file' && file.length)
        return renderAttachment(file, false);
      return rich || (plain ? `<p>${escape(plain)}</p>` : '');
    }
    if (tag === 'ac:task-list') return `<ul>${children()}</ul>`;
    if (tag === 'ac:task') return `<li>${children()}</li>`;
    if (tag === 'ac:task-status' || tag === 'ac:task-id') return '';
    if (!safeTags.has(tag)) return children();
    if (tag === 'pre') {
      return `<pre><code>${escape(normalizeIndentation(children(true)))}</code></pre>`;
    }
    if (tag === 'br' || tag === 'hr') return `<${tag}>`;
    let attrs = '';
    if (tag === 'ol') {
      const start = el.attr('start');
      if (start && /^-?\d{1,9}$/.test(start)) attrs = ` start="${start}"`;
    }
    if (tag === 'a') {
      const href = el.attr('href')?.trim();
      if (
        href &&
        /^(?:https?:\/\/|mailto:|#)/i.test(href) &&
        !/["<>]/.test(href) &&
        !Array.from(href).some((char) => char.charCodeAt(0) <= 32)
      )
        attrs = ` href="${escape(href)}"`;
    }
    if (tag === 'td' || tag === 'th') {
      for (const name of ['colspan', 'rowspan']) {
        const value = el.attr(name);
        if (value && /^\d{1,2}$/.test(value)) attrs += ` ${name}="${value}"`;
      }
    }
    const style = el.attr('style');
    if (style) {
      const safe = allowedTextStyle(style);
      if (safe) attrs += ` style="${escape(safe)}"`;
    }
    return `<${tag}${attrs}>${children()}</${tag}>`;
  }
  return $.root()
    .contents()
    .toArray()
    .map((node) => render(node, 0))
    .join('');
}

function macroParameter(el: any, name: string): string {
  return (
    el
      .children('ac\\:parameter')
      .filter((_, node) => (node as any).attribs?.['ac:name'] === name)
      .first()
      .text()
      .trim() || ''
  );
}
