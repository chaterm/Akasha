import { Extension } from "@tiptap/core";
import { isChangeOrigin } from "@tiptap/extension-collaboration";
import { Fragment, type Node } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { fixTablesKey, TableMap } from "@tiptap/pm/tables";
import { Mapping } from "@tiptap/pm/transform";

// Imported tables may specify widths only on their first row. The default
// fixTables emits one step per cell, making changed-range mapping quadratic.
function repairWidths(table: Node): Node | null {
  const problems = TableMap.get(table).problems;
  if (!problems || problems.length < 100) return null;
  const widths = new Map<number, readonly number[]>();
  for (const problem of problems) {
    // Leave structural repairs and their position mapping to prosemirror-tables.
    if (problem.type !== "colwidth mismatch") return null;
    widths.set(problem.pos, problem.colwidth);
  }

  const rows: Node[] = [];
  table.forEach((row, rowOffset) => {
    const cells: Node[] = [];
    let changed = false;
    row.forEach((cell, offset) => {
      const colwidth = widths.get(rowOffset + 1 + offset);
      if (colwidth) {
        changed = true;
        cells.push(
          cell.type.create(
            { ...cell.attrs, colwidth },
            cell.content,
            cell.marks,
          ),
        );
      } else {
        cells.push(cell);
      }
    });
    rows.push(changed ? row.copy(Fragment.from(cells)) : row);
  });
  return table.copy(Fragment.from(rows));
}

export const TableWidthRepair = Extension.create({
  name: "tableWidthRepair",
  priority: 110, // Run before tableEditing's appendTransaction.
  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction: (transactions, _old, state) => {
          if (
            !this.editor.isEditable ||
            !transactions.some((tr) => tr.docChanged && isChangeOrigin(tr))
          )
            return;
          const tr = state.tr;
          state.doc.descendants((node, pos) => {
            if (node.type.spec.tableRole !== "table") return;
            const repaired = repairWidths(node);
            if (repaired) tr.replaceWith(pos, pos + node.nodeSize, repaired);
          });
          if (!tr.docChanged) return;
          // Only attributes changed, so every selection position is unchanged.
          return tr
            .setSelection(state.selection.map(tr.doc, new Mapping()))
            .setStoredMarks(state.storedMarks)
            .setMeta(fixTablesKey, { fixTables: true })
            .setMeta("preventAutolink", true)
            .setMeta("addToHistory", false);
        },
      }),
    ];
  },
});
