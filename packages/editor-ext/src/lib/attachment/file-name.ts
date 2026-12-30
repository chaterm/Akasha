// Older imported rows can have only a URL, without an explicit attachmentId.
export function localAttachmentId(attrs: {
  url?: unknown;
  attachmentId?: unknown;
}): string | null {
  if (typeof attrs.url !== 'string') return null;
  const id = attrs.url.match(
    /^\/(?:api\/)?files\/([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})\//i,
  )?.[1];
  if (!id || (attrs.attachmentId && attrs.attachmentId !== id)) return null;
  return id;
}

export function attachmentExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot) : '';
}

// The storage key and MIME type do not change on rename.
export function isValidAttachmentRename(
  original: string,
  name: string,
): boolean {
  return (
    !!name &&
    name === name.trim() &&
    !/[\\/:*?"<>|\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(
      name,
    ) &&
    !/\.$/.test(name) &&
    !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(name) &&
    attachmentExtension(original).toLowerCase() ===
      attachmentExtension(name).toLowerCase() &&
    new TextEncoder().encode(name).length <= 255
  );
}
