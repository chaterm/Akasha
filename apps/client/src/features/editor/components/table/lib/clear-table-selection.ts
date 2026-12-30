import type { Editor } from "@tiptap/react";
import { isInTable, selectedRect } from "@tiptap/pm/tables";

export function clearTableSelection(editor: Editor) {
  const { state, view } = editor;
  if (!editor.isEditable || !isInTable(state)) return false;
  const { map, tableStart, left, right, top, bottom } = selectedRect(state);
  const paragraph = state.schema.nodes.paragraph;
  if (!paragraph) return false;
  const offsets = new Set<number>();
  for (let row = top; row < bottom; row++)
    for (let col = left; col < right; col++)
      offsets.add(map.map[row * map.width + col]);
  const positions = [...offsets]
    .map((offset) => tableStart + offset)
    .sort((a, b) => b - a);
  const tr = state.tr;
  for (const cellPos of positions) {
    const node = tr.doc.nodeAt(cellPos);
    if (!node) continue;
    tr.replaceWith(
      cellPos + 1,
      cellPos + node.nodeSize - 1,
      paragraph.create(),
    );
  }
  if (!tr.docChanged) return false;
  view.dispatch(tr);
  editor.commands.focus();
  return true;
}
