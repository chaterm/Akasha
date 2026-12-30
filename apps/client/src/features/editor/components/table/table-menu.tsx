import React, { useCallback } from "react";
import type { EditorMenuProps, ShouldShowProps } from "./types/types.ts";
import { isCellSelection, isTextSelected } from "@docmost/editor-ext";
import { BubbleMenu } from "@tiptap/react/menus";
import { TableSelectionToolbar } from "./table-selection-toolbar";
import {
  TABLE_BUBBLE_MENU_OPTIONS,
  activeElementInDatabase,
  useTableBubbleMenu,
} from "./lib/use-table-bubble-menu";

export const TableMenu = ({ editor }: EditorMenuProps): JSX.Element => {
  const { databaseFocused, getReferencedVirtualElement, setToolbarRef } =
    useTableBubbleMenu(editor, "table-menu");

  const shouldShow = useCallback(
    ({ state }: ShouldShowProps) => {
      if (!state) {
        return false;
      }

      if (!editor.isEditable || !editor.isFocused) return false;
      if (activeElementInDatabase()) return false;
      if (isTextSelected(editor)) return false;
      return editor.isActive("table") && !isCellSelection(state.selection);
    },
    [editor],
  );

  if (databaseFocused) return <></>;

  return (
    <BubbleMenu
      editor={editor}
      pluginKey="table-menu"
      updateDelay={0}
      resizeDelay={0}
      getReferencedVirtualElement={getReferencedVirtualElement}
      ref={setToolbarRef}
      options={TABLE_BUBBLE_MENU_OPTIONS}
      shouldShow={shouldShow}
    >
      <TableSelectionToolbar editor={editor} mode="single" />
    </BubbleMenu>
  );
};

export default TableMenu;
