import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import { TextSelection } from "@tiptap/pm/state";
import { TableMap, fixTablesKey } from "@tiptap/pm/tables";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { expect, it } from "vitest";
import { TableWidthRepair } from "./table-width-repair";
import { ReadOnlyPageDocument } from "../page-collaboration";

function syncTable(editable: boolean, count: number) {
  const editor = new Editor({
    editable,
    extensions: [
      StarterKit,
      TableKit,
      TableWidthRepair,
      ...(editable ? [] : [ReadOnlyPageDocument]),
    ],
  });
  try {
    const { state } = editor;
    const table = state.schema.nodeFromJSON({
      type: "table",
      content: Array.from({ length: count }, (_, i) => ({
        type: "tableRow",
        content: [
          {
            type: i === 0 ? "tableHeader" : "tableCell",
            attrs: { colspan: 2, colwidth: i === 0 ? [120, 180] : null },
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: String(i) }],
              },
            ],
          },
        ],
      })),
    });
    const tr = state.tr.replaceWith(0, state.doc.content.size, table);
    tr.setSelection(TextSelection.create(tr.doc, 5));
    tr.setMeta(ySyncPluginKey, { isChangeOrigin: true });
    return { ...state.applyTransaction(tr), table };
  } finally {
    editor.destroy();
  }
}

it("repairs a large width-only mismatch in one step without changing the cursor or merged cells", () => {
  const { state, transactions, table } = syncTable(true, 150);
  const repairs = transactions.filter((tr) => tr.getMeta(fixTablesKey));
  expect(repairs).toHaveLength(1);
  expect(repairs[0].steps).toHaveLength(1);
  expect(repairs[0].getMeta("addToHistory")).toBe(false);
  expect(state.selection.from).toBe(5);
  const result = state.doc.firstChild;
  expect(result.textContent).toBe(table.textContent);
  expect(result.lastChild.firstChild.attrs).toMatchObject({
    colspan: 2,
    colwidth: [120, 180],
  });
  expect(TableMap.get(result).problems).toBeNull();
});

it("keeps small repairs on the native table editing path", () => {
  const { transactions } = syncTable(true, 4);
  expect(
    transactions.find((tr) => tr.getMeta(fixTablesKey)).steps,
  ).toHaveLength(3);
});

it("does not write width corrections back from a reader", () => {
  const { state, table, transactions } = syncTable(false, 150);
  expect(transactions).toHaveLength(1);
  expect(state.doc.firstChild.eq(table)).toBe(true);
});
