import { findParentNode } from "@tiptap/react";
import type { Editor } from "@tiptap/react";

export function findSelectionTable(editor: Editor) {
  return findParentNode(
    (node) => node.type.spec.tableRole === "table",
  )(editor.state.selection);
}
