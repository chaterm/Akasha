import { Menu } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import {
  IconArrowsHorizontal,
  IconCopy,
  IconTableColumn,
  IconTableRow,
  IconTrashX,
} from "@tabler/icons-react";
import { DOMSerializer, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Editor } from "@tiptap/react";
import { useTranslation } from "react-i18next";
import { fitExistingTableColumns } from "./lib/fit-table-columns";
import { findSelectionTable } from "./lib/find-selection-table";
import { useTableDeleteActions } from "./use-table-delete-actions";

function tableToText(node: ProseMirrorNode) {
  const rows: string[] = [];
  node.forEach((row) => {
    if (row.type.spec.tableRole !== "row") return;
    const cells: string[] = [];
    row.forEach((cell) => {
      if (
        cell.type.spec.tableRole === "cell" ||
        cell.type.spec.tableRole === "header_cell"
      ) {
        cells.push(cell.textContent);
      }
    });
    rows.push(cells.join("\t"));
  });
  return rows.join("\n");
}

async function writeTableClipboard(
  editor: Editor,
  table: ProseMirrorNode,
): Promise<boolean> {
  const serializer = DOMSerializer.fromSchema(editor.schema);
  const wrapper = document.createElement("div");
  wrapper.appendChild(serializer.serializeNode(table));
  const html = wrapper.innerHTML;
  const text = tableToText(table);
  const writePlainText = async () => {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  };
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      try {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([html], { type: "text/html" }),
            "text/plain": new Blob([text], { type: "text/plain" }),
          }),
        ]);
        return true;
      } catch {
        // Fall through to a plain-text copy when rich clipboard write fails.
      }
    }
    return await writePlainText();
  } catch {
    return false;
  }
}

export function TableActionsMenuItems({
  editor,
  onClose,
}: {
  editor: Editor;
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  const { available, run } = useTableDeleteActions(editor);
  const table = findSelectionTable(editor);

  const fitColumns = () => {
    if (table && fitExistingTableColumns(editor, table.pos)) {
      editor.commands.focus();
    }
    onClose?.();
  };

  return (
    <>
      <Menu.Item
        leftSection={<IconArrowsHorizontal size={16} />}
        disabled={!table}
        onClick={fitColumns}
      >
        {t("Fit columns to content")}
      </Menu.Item>
      <Menu.Item
        leftSection={<IconTableRow size={16} />}
        onClick={() => {
          editor.chain().focus().toggleHeaderRow().run();
          onClose?.();
        }}
      >
        {t("Toggle header row")}
      </Menu.Item>
      <Menu.Item
        leftSection={<IconTableColumn size={16} />}
        onClick={() => {
          editor.chain().focus().toggleHeaderColumn().run();
          onClose?.();
        }}
      >
        {t("Toggle header column")}
      </Menu.Item>
      <Menu.Item
        leftSection={<IconCopy size={16} />}
        disabled={!table}
        onClick={() => {
          if (table) {
            void writeTableClipboard(editor, table.node).then((copied) => {
              notifications.show(
                copied
                  ? { message: t("Table copied") }
                  : { message: t("Failed to copy table"), color: "red" },
              );
            });
          }
          onClose?.();
        }}
      >
        {t("Copy table")}
      </Menu.Item>
      <Menu.Divider />
      <Menu.Item
        color="red"
        disabled={!available.deleteTable}
        leftSection={<IconTrashX size={16} />}
        onClick={() => {
          run("deleteTable");
          onClose?.();
        }}
      >
        {t("Delete table")}
      </Menu.Item>
    </>
  );
}
