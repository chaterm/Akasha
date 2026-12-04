import { useCallback } from "react";
import { findParentNodeClosestToPos } from "@tiptap/core";
import type { EditorState } from "@tiptap/pm/state";
import { isInTable, selectedRect } from "@tiptap/pm/tables";
import { type Editor, useEditorState } from "@tiptap/react";

type DeleteAction = "deleteColumn" | "deleteRow" | "deleteTable";

const unavailable = {
  deleteColumn: false,
  deleteRow: false,
  deleteTable: false,
};

function getTableDeleteAvailability(state: EditorState, tablePos?: number) {
  if (!isInTable(state)) return unavailable;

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
