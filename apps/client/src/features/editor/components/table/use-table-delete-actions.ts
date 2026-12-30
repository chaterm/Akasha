import { useCallback } from "react";
import { findParentNodeClosestToPos } from "@tiptap/core";
import type { EditorState } from "@tiptap/pm/state";
import { isInTable, selectedRect } from "@tiptap/pm/tables";
import { type Editor, useEditorState } from "@tiptap/react";
import { isCellSelection } from "@docmost/editor-ext";

type DeleteAction = "deleteColumn" | "deleteRow" | "deleteTable";

const unavailable = {
  deleteColumn: false,
  deleteRow: false,
  deleteTable: false,
};

function plainCellAvailability(state: EditorState) {
  const $pos = state.selection.$from;
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    const role = node.type.spec.tableRole;
    if (role !== "cell" && role !== "header_cell") continue;
    if ((node.attrs.colspan ?? 1) > 1 || (node.attrs.rowspan ?? 1) > 1) {
      return null;
    }
    let tableDepth = depth - 1;
    while (
      tableDepth > 0 &&
      $pos.node(tableDepth).type.spec.tableRole !== "table"
    ) {
      tableDepth--;
    }
    if (tableDepth <= 0) return null;
    const table = $pos.node(tableDepth);
    let multiColumn = false;
    for (let row = 0; row < table.childCount; row++) {
      const rowNode = table.child(row);
      if (
        rowNode.childCount > 1 ||
        (rowNode.childCount === 1 &&
          (rowNode.child(0).attrs.colspan ?? 1) > 1)
      ) {
        multiColumn = true;
        break;
      }
    }
    return {
      tablePos: $pos.before(tableDepth),
      deleteColumn: multiColumn,
      deleteRow: table.childCount > 1,
      deleteTable: true,
    };
  }
  return null;
}

function getTableDeleteAvailability(state: EditorState, tablePos?: number) {
  if (!isInTable(state)) return unavailable;

  if (!isCellSelection(state.selection)) {
    const plain = plainCellAvailability(state);
    if (plain) {
      if (tablePos !== undefined && tablePos !== plain.tablePos) {
        return unavailable;
      }
      return {
        deleteColumn: plain.deleteColumn,
        deleteRow: plain.deleteRow,
        deleteTable: plain.deleteTable,
      };
    }
  }

  // ProseMirror checks for deletion of all rows/columns only when dispatching,
  // so editor.can() does not report this restriction.
  const { map, left, right, top, bottom, tableStart } = selectedRect(state);
  const selectedTablePos = tableStart - 1;
  if (tablePos !== undefined && tablePos !== selectedTablePos)
    return unavailable;

  // deleteTable targets the anchor, whereas selectedRect uses the head cell.
  const anchorTable = findParentNodeClosestToPos(
    state.selection.$anchor,
    (node) => node.type.spec.tableRole === "table",
  );

  return {
    deleteColumn: left > 0 || right < map.width,
    deleteRow: top > 0 || bottom < map.height,
    deleteTable: anchorTable?.pos === selectedTablePos,
  };
}

export function useTableDeleteActions(editor: Editor, tablePos?: number) {
  const available = useEditorState({
    editor,
    selector: ({ editor }) =>
      editor.isEditable
        ? getTableDeleteAvailability(editor.state, tablePos)
        : unavailable,
  });

  const run = useCallback(
    (action: DeleteAction) => {
      if (
        editor.isEditable &&
        getTableDeleteAvailability(editor.state, tablePos)[action]
      ) {
        editor.chain().focus()[action]().run();
      }
    },
    [editor, tablePos],
  );

  return { available, run };
}
