import { load } from 'cheerio';

const safeTags = new Set(
  'p div span h1 h2 h3 h4 h5 h6 strong b em i u s del strike sub sup blockquote pre code ul ol li table thead tbody tfoot tr td th br hr a'.split(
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
const dynamicMacrosWithoutHistory = new Set([
  'attachments',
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
};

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

export function confluenceStorageToHtml(
  body: string,
  resolve: (
    filename: string,
    version?: string,
    samePage?: boolean,
  ) => ArchivedFile | undefined,
) {
  const $ = load(body, { xml: true }, false);
  // Never emit arbitrary source tags, data-* attributes or remote media.
  function render(node: Node, depth: number): string {
    if (depth > 80)
      throw new Error('Confluence page markup is too deeply nested');
    if (node.type === 'text') return escape(node.data);
    if (node.type === 'cdata')
      return node.children.map((x) => render(x, depth + 1)).join('');
    if (node.type !== 'tag' || drop.has(node.name)) return '';
    const tag = node.name;
    const el = $(node);
    const children = () =>
      node.children.map((x) => render(x, depth + 1)).join('');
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
      const rich = el
        .children('ac\\:rich-text-body')
        .toArray()
        .map((x) => render(x, depth + 1))
        .join('');
      const plain = el.children('ac\\:plain-text-body').text();
      if (dynamicMacrosWithoutHistory.has(macro)) return '';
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
        return `<pre><code>${escape(plain)}</code></pre>`;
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
    if (tag === 'br' || tag === 'hr') return `<${tag}>`;
    let attrs = '';
    if (tag === 'a') {
      const href = el.attr('href')?.trim();
      if (
        href &&
        /^(?:https?:\/\/|mailto:|#)/i.test(href) &&
        !/[\u0000- "<>]/.test(href)
      )
        attrs = ` href="${escape(href)}"`;
    }
    if (tag === 'td' || tag === 'th') {
      for (const name of ['colspan', 'rowspan']) {
        const value = el.attr(name);
        if (value && /^\d{1,2}$/.test(value)) attrs += ` ${name}="${value}"`;
      }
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
