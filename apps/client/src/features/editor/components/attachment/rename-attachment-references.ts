import { localAttachmentId } from "@docmost/editor-ext";
import type { Transaction } from "@tiptap/pm/state";

const media = new Set([
  "pdf",
  "image",
  "video",
  "audio",
  "drawio",
  "excalidraw",
]);

// A reference may be a file row, a standalone block, embedded media or a link.
// Only touch URLs for this instance; never replace file names in arbitrary text.
export function renameAttachmentReferences(
  tr: Transaction,
  id: string,
  previous: string,
  name: string,
) {
  const origin = window.location.origin;
  const filename = encodeURIComponent(name);
  function renameUrl(value: unknown, attachmentId?: string) {
    if (typeof value !== "string") return;
    const absolute = value.startsWith(`${origin}/`);
    const url = absolute ? value.slice(origin.length) : value;
    if (localAttachmentId({ url, attachmentId }) !== id) return;
    const suffix = url.match(/[?#].*$/)?.[0] ?? "";
    return `${absolute ? origin : ""}/api/files/${id}/${filename}${suffix}`;
  }

  tr.doc.descendants((node, pos) => {
    const type = node.type.name;
    if (type === "attachment" || media.has(type)) {
      const key = type === "attachment" ? "url" : "src";
      const url = renameUrl(node.attrs[key], node.attrs.attachmentId);
      if (!url) return;
      const attrs = { ...node.attrs, [key]: url };
      if (type === "attachment" || type === "pdf") attrs.name = name;
      if (attrs.title === previous) attrs.title = name;
      tr.setNodeMarkup(tr.mapping.map(pos), undefined, attrs);
      return;
    }
    if (!node.isText) return;
    const link = node.marks.find((mark) => mark.type.name === "link");
    if (!link) return;
    const href = renameUrl(link.attrs.href);
    if (!href) return;
    const marks = node.marks.map((mark) =>
      mark === link ? mark.type.create({ ...mark.attrs, href }) : mark,
    );
    const text =
      node.text === link.attrs.href
        ? href
        : node.text === previous
          ? name
          : node.text;
    const from = tr.mapping.map(pos);
    tr.replaceWith(
      from,
      from + node.nodeSize,
      node.type.schema.text(text, marks),
    );
  });
}
