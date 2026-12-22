import type { Editor } from "@tiptap/core";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import {
  createTextMeasure,
  fitTableColumnsInFragment,
  fitTableColumnsInNode,
} from "@docmost/editor-ext";

function contentWidth(element: HTMLElement) {
  const style = element.ownerDocument.defaultView?.getComputedStyle(element);
  const padding =
    (parseFloat(style?.paddingLeft || "") || 0) +
    (parseFloat(style?.paddingRight || "") || 0);
  return Math.max(0, element.clientWidth - padding - 1);
}

export function fitPastedTableColumns(
  fragment: Fragment,
  editorDom: HTMLElement,
): Fragment {
  return fitTableColumnsInFragment(fragment, {
    measure: createTextMeasure(editorDom),
    availableWidth: contentWidth(editorDom),
    skipTablesWithExplicitWidths: true,
  });
}

function sameColwidth(
  a: number[] | null | undefined,
  b: number[] | null | undefined,
) {
  if (!a || !b) return (a ?? null) === (b ?? null);
  return a.length === b.length && a.every((width, i) => width === b[i]);
}

function applyFittedTableAttrs(
  tr: Transaction,
  original: PMNode,
  fitted: PMNode,
  pos: number,
) {
  if (
    original.type.spec.tableRole === "table" &&
    original.attrs.contentFitColumns !== fitted.attrs.contentFitColumns
  ) {
    tr.setNodeAttribute(pos, "contentFitColumns", fitted.attrs.contentFitColumns);
  }
  if (
    (original.type.spec.tableRole === "cell" ||
      original.type.spec.tableRole === "header_cell") &&
    !sameColwidth(original.attrs.colwidth, fitted.attrs.colwidth)
  ) {
    tr.setNodeAttribute(pos, "colwidth", fitted.attrs.colwidth);
  }
  if (original.isLeaf) return;
  let childPos = pos + 1;
  let index = 0;
  original.forEach((child) => {
    applyFittedTableAttrs(tr, child, fitted.child(index), childPos);
    childPos += child.nodeSize;
    index++;
  });
}

export function fitExistingTableColumns(
  editor: Editor,
  tablePos: number,
): boolean {
  if (!editor.isEditable) return false;
  const { state, view } = editor;
  const table = state.doc.nodeAt(tablePos);
  const wrapper = view.nodeDOM(tablePos);
  if (
    table?.type.spec.tableRole !== "table" ||
    !(wrapper instanceof HTMLElement)
  )
    return false;
  const fitted = fitTableColumnsInNode(table, {
    measure: createTextMeasure(view.dom),
    availableWidth: contentWidth(wrapper),
    skipTablesWithExplicitWidths: false,
  });
  const tr = state.tr;
  applyFittedTableAttrs(tr, table, fitted, tablePos);
  if (tr.docChanged) view.dispatch(tr);
  return true;
}
