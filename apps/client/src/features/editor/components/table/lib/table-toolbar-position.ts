import type { Editor } from "@tiptap/react";
import { posToDOMRect } from "@tiptap/react";
import { createToolbarVirtualElement } from "@/features/editor/components/common/floating-toolbar-position";
import { findSelectionTable } from "./find-selection-table";
import { tableWrapperElement } from "./table-wrapper";

export function createTableToolbarVirtualElement(
  editor: Editor,
  getToolbar: () => HTMLElement | null,
) {
  const { selection } = editor.state;
  const table = findSelectionTable(editor);
  const tableDom = table ? editor.view.nodeDOM(table.pos) : null;
  const wrapper =
    tableDom instanceof HTMLElement
      ? (tableWrapperElement(tableDom) ?? tableDom)
      : null;
  const tableRect = wrapper
    ? wrapper.getBoundingClientRect()
    : posToDOMRect(editor.view, selection.from, selection.to);

  return createToolbarVirtualElement({
    anchor: editor.view.dom,
    getBottom: () => tableRect.bottom,
    getToolbarHeight: () => getToolbar()?.offsetHeight ?? 0,
    alignX: "center",
  });
}
