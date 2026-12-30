import React, { useCallback } from "react";
import {
  EditorMenuProps,
  ShouldShowProps,
} from "@/features/editor/components/table/types/types.ts";
import { isCellSelection } from "@docmost/editor-ext";
import { BubbleMenu } from "@tiptap/react/menus";
import { TableSelectionToolbar } from "./table-selection-toolbar";
import {
  TABLE_BUBBLE_MENU_OPTIONS,
  activeElementInDatabase,
  useTableBubbleMenu,
} from "./lib/use-table-bubble-menu";

export const TableCellMenu = React.memo(
  ({ editor, appendTo }: EditorMenuProps): JSX.Element => {
    const { databaseFocused, getReferencedVirtualElement, setToolbarRef } =
      useTableBubbleMenu(editor, "table-cell-menu");

    const shouldShow = useCallback(
      ({ state }: ShouldShowProps) => {
        if (!state) {
          return false;
        }

        if (activeElementInDatabase()) return false;

        return (
          editor.isEditable &&
          editor.isFocused &&
          isCellSelection(state.selection)
        );
      },
      [editor],
    );

    if (databaseFocused) return <></>;

    return (
      <BubbleMenu
        editor={editor}
        pluginKey="table-cell-menu"
        updateDelay={0}
        appendTo={() => {
          return appendTo?.current;
        }}
        getReferencedVirtualElement={getReferencedVirtualElement}
        ref={setToolbarRef}
        options={TABLE_BUBBLE_MENU_OPTIONS}
        shouldShow={shouldShow}
      >
        <TableSelectionToolbar editor={editor} mode="multi" />
      </BubbleMenu>
    );
  },
);

export default TableCellMenu;
