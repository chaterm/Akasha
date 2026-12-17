import { TextStyle as TiptapTextStyle } from "@tiptap/extension-text-style";
import type { MarkType, Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";

const hasVisibleAttrs = (marks: readonly ProseMirrorNode["marks"][number][]) =>
  marks.some((mark) => Object.values(mark.attrs).some((value) => !!value));

export const removeEmptyTextStyleInSelection = (
  tr: Transaction,
  type: MarkType,
) => {
  const { selection } = tr;

  if (selection.empty) {
    const stored = tr.storedMarks?.find((mark) => mark.type === type);

    if (stored && !hasVisibleAttrs([stored])) {
      tr.removeStoredMark(type);
    }

    return true;
  }

  selection.ranges.forEach((range) => {
    const from = range.$from.pos;
    const to = range.$to.pos;

    tr.doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isInline) {
        return true;
      }

      const marks = node.marks.filter((mark) => mark.type === type);

      if (marks.length > 0 && !hasVisibleAttrs(marks)) {
        tr.removeMark(
          Math.max(pos, from),
          Math.min(pos + node.nodeSize, to),
          type,
        );
      }

      return false;
    });
  });

  return true;
};

export const TextStyle = TiptapTextStyle.extend({
  addCommands() {
    return {
      ...this.parent?.(),

      removeEmptyTextStyle:
        () =>
        ({ tr }) =>
          removeEmptyTextStyleInSelection(tr, this.type),
    };
  },
});
