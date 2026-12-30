import { useState } from "react";
import { Menu } from "@mantine/core";
import {
  IconBoxMargin,
  IconColumnInsertLeft,
  IconColumnInsertRight,
  IconColumnRemove,
  IconDots,
  IconEraser,
  IconRowInsertBottom,
  IconRowInsertTop,
  IconRowRemove,
  IconSquareToggle,
  IconTableRow,
} from "@tabler/icons-react";
import type { Editor } from "@tiptap/react";
import { useEditorState } from "@tiptap/react";
import { isCellSelection } from "@docmost/editor-ext";
import { useTranslation } from "react-i18next";
import { TableBackgroundColor } from "./table-background-color";
import { TableTextAlignment } from "./table-text-alignment";
import { TableActionsMenuItems } from "./table-actions-menu";
import { useTableDeleteActions } from "./use-table-delete-actions";
import { clearTableSelection } from "./lib/clear-table-selection";
import { ToolbarIconButton } from "@/features/editor/components/common/toolbar-icon-button";
import classes from "../common/toolbar-menu.module.css";

export function TableSelectionToolbar({
  editor,
  mode,
}: {
  editor: Editor;
  mode: "single" | "multi";
}) {
  const { t } = useTranslation();
  const [moreOpen, setMoreOpen] = useState(false);
  const { available, run } = useTableDeleteActions(editor);
  const state = useEditorState({
    editor,
    selector: (ctx) => {
      const current = ctx.editor;
      if (!current) return null;
      const selection = current.state.selection;
      if (isCellSelection(selection)) {
        return {
          canMerge: current.can().mergeCells(),
          canSplit: current.can().splitCell(),
        };
      }
      let canSplit = false;
      const $from = selection.$from;
      for (let depth = $from.depth; depth > 0; depth--) {
        const node = $from.node(depth);
        const role = node.type.spec.tableRole;
        if (role === "cell" || role === "header_cell") {
          canSplit =
            (node.attrs.colspan ?? 1) > 1 ||
            (node.attrs.rowspan ?? 1) > 1;
          break;
        }
        if (role === "table") break;
      }
      return { canMerge: false, canSplit };
    },
  });
  if (!state) return null;

  const single = mode === "single";

  return (
    <div className={classes.toolbar}>
      <TableBackgroundColor editor={editor} />
      <TableTextAlignment editor={editor} />

      <div className={classes.divider} />

      <ToolbarIconButton
        withinPortal={false}
        label={t("Toggle header cell")}
        onClick={() => editor.chain().focus().toggleHeaderCell().run()}
      >
        <IconTableRow size={18} />
      </ToolbarIconButton>
      <ToolbarIconButton
        withinPortal={false}
        label={single ? t("Clear cell") : t("Clear cells")}
        onClick={() => clearTableSelection(editor)}
      >
        <IconEraser size={18} />
      </ToolbarIconButton>

      <div className={classes.divider} />

      <ToolbarIconButton
        withinPortal={false}
        label={t("Merge cells")}
        disabled={!state.canMerge}
        onClick={() => editor.chain().focus().mergeCells().run()}
      >
        <IconBoxMargin size={18} />
      </ToolbarIconButton>
      <ToolbarIconButton
        withinPortal={false}
        label={t("Split cell")}
        disabled={!state.canSplit}
        onClick={() => editor.chain().focus().splitCell().run()}
      >
        <IconSquareToggle size={18} />
      </ToolbarIconButton>

      {single ? (
        <>
          <div className={classes.divider} />
          <ToolbarIconButton
        withinPortal={false}
            label={t("Add column left")}
            onClick={() => editor.chain().focus().addColumnBefore().run()}
          >
            <IconColumnInsertLeft size={18} />
          </ToolbarIconButton>
          <ToolbarIconButton
        withinPortal={false}
            label={t("Add column right")}
            onClick={() => editor.chain().focus().addColumnAfter().run()}
          >
            <IconColumnInsertRight size={18} />
          </ToolbarIconButton>
          <ToolbarIconButton
        withinPortal={false}
            label={t("Delete current column")}
            disabled={!available.deleteColumn}
            onClick={() => run("deleteColumn")}
          >
            <IconColumnRemove size={18} />
          </ToolbarIconButton>
          <div className={classes.divider} />
          <ToolbarIconButton
        withinPortal={false}
            label={t("Add row above")}
            onClick={() => editor.chain().focus().addRowBefore().run()}
          >
            <IconRowInsertTop size={18} />
          </ToolbarIconButton>
          <ToolbarIconButton
        withinPortal={false}
            label={t("Add row below")}
            onClick={() => editor.chain().focus().addRowAfter().run()}
          >
            <IconRowInsertBottom size={18} />
          </ToolbarIconButton>
          <ToolbarIconButton
        withinPortal={false}
            label={t("Delete current row")}
            disabled={!available.deleteRow}
            onClick={() => run("deleteRow")}
          >
            <IconRowRemove size={18} />
          </ToolbarIconButton>
        </>
      ) : (
        <>
          <div className={classes.divider} />
          <ToolbarIconButton
        withinPortal={false}
            label={t("Delete columns")}
            disabled={!available.deleteColumn}
            onClick={() => run("deleteColumn")}
          >
            <IconColumnRemove size={18} />
          </ToolbarIconButton>
          <ToolbarIconButton
        withinPortal={false}
            label={t("Delete rows")}
            disabled={!available.deleteRow}
            onClick={() => run("deleteRow")}
          >
            <IconRowRemove size={18} />
          </ToolbarIconButton>
        </>
      )}

      <div className={classes.divider} />

      <Menu
        opened={moreOpen}
        onChange={setMoreOpen}
        position={single ? "top-end" : "bottom-end"}
        shadow="md"
        withinPortal
      >
        <Menu.Target>
          <span style={{ display: "inline-flex" }}>
            <ToolbarIconButton
              label={t("More table actions")}
              withinPortal={false}
              tooltipDisabled={moreOpen}
            >
              <IconDots size={18} />
            </ToolbarIconButton>
          </span>
        </Menu.Target>
        <Menu.Dropdown>
          <TableActionsMenuItems
            editor={editor}
            onClose={() => setMoreOpen(false)}
          />
        </Menu.Dropdown>
      </Menu>
    </div>
  );
}
