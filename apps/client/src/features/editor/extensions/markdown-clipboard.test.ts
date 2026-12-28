import { Callout, CustomTable, TableView } from "@docmost/editor-ext";
import { Editor, type JSONContent } from "@tiptap/core";
import { Fragment } from "@tiptap/pm/model";
import { TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { StarterKit } from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import { MarkdownClipboard } from "./markdown-clipboard";
import {
  fitExistingTableColumns,
  fitPastedTableColumns,
} from "../components/table/lib/fit-table-columns";

let editor: Editor;

function createEditor(content: JSONContent[], cursor: number) {
  editor?.destroy();
  editor = new Editor({
    extensions: [
      StarterKit,
      CustomTable.configure({ resizable: true, View: TableView }),
      TableRow,
      TableHeader,
      TableCell,
      Callout.extend({ content: "block+", addNodeView: null }),
      MarkdownClipboard.configure({ transformPastedText: true }),
    ],
    content: { type: "doc", content },
  });
  editor.commands.setTextSelection(cursor);
}

function pastePlainText(text: string) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { getData: (type: string) => (type === "text/plain" ? text : "") },
  });
  editor.view.dom.dispatchEvent(event);
}

function textBeforeCursor() {
  const { $from } = editor.state.selection;
  return $from.parent.textBetween(0, $from.parentOffset);
}

function topLevelNodes() {
  const nodes: [string, string][] = [];
  editor.state.doc.forEach((node) =>
    nodes.push([node.type.name, node.textContent]),
  );
  return nodes;
}

afterEach(() => editor?.destroy());

describe("pasting plain text", () => {
  it("puts the cursor after the pasted text", () => {
    createEditor([{ type: "paragraph" }], 1);

    pastePlainText("22818482");

    expect(editor.getText()).toBe("22818482");
    expect(textBeforeCursor()).toBe("22818482");
  });

  it("puts the cursor after text pasted mid-paragraph", () => {
    createEditor(
      [{ type: "paragraph", content: [{ type: "text", text: "ab cd" }] }],
      4,
    );

    pastePlainText("123");

    expect(editor.getText()).toBe("ab 123cd");
    expect(textBeforeCursor()).toBe("ab 123");
  });

  it("puts the cursor at the end of the last pasted paragraph", () => {
    createEditor([{ type: "paragraph" }], 1);

    pastePlainText("first\n\nsecond");

    expect(editor.state.doc.childCount).toBe(2);
    expect(editor.state.selection.$from.parent.textContent).toBe("second");
    expect(textBeforeCursor()).toBe("second");
  });

  it("puts the cursor at the end of a pasted list", () => {
    createEditor([{ type: "paragraph" }], 1);

    pastePlainText("- one\n- two");

    expect(editor.state.doc.firstChild?.type.name).toBe("bulletList");
    expect(textBeforeCursor()).toBe("two");
  });

  it("keeps the text after the cursor out of a pasted table", () => {
    createEditor(
      [{ type: "paragraph", content: [{ type: "text", text: "ab cd" }] }],
      4,
    );

    pastePlainText("| a | b |\n|---|---|\n| 1 | 2 |");

    expect(topLevelNodes()).toEqual([
      ["paragraph", "ab "],
      ["table", "ab12"],
      ["paragraph", "cd"],
    ]);
  });

  it("keeps the text after the cursor out of a pasted callout", () => {
    createEditor(
      [{ type: "paragraph", content: [{ type: "text", text: "ab cd" }] }],
      4,
    );

    pastePlainText(":::info\nnote\n:::");

    expect(topLevelNodes()).toEqual([
      ["paragraph", "ab "],
      ["callout", "note"],
      ["paragraph", "cd"],
    ]);
  });

  it("fills an empty list item at the end of a pasted callout", () => {
    createEditor(
      [{ type: "paragraph", content: [{ type: "text", text: "ab cd" }] }],
      4,
    );

    pastePlainText(":::info\n- a\n-\n:::");

    expect(() => editor.state.doc.check()).not.toThrow();
    expect(topLevelNodes()).toEqual([
      ["paragraph", "ab "],
      ["callout", "a"],
      ["paragraph", "cd"],
    ]);
  });
});

const longText = "交付说明需包含验收结果、影响范围及回滚步骤".repeat(6);

function tableWidths() {
  const table = editor.state.doc.firstChild!;
  return table.firstChild!.content.content.map((cell) => cell.attrs.colwidth);
}

const contentTable = [
  "| 状态 | 说明 |",
  "| --- | --- |",
  `| 通过 | ${longText} |`,
].join("\n");

describe("fitting Markdown table columns", () => {
  it("uses 320px as a fallback when the editor width is unknown", () => {
    createEditor([{ type: "paragraph" }], 1);
    pastePlainText(contentTable);

    const table = editor.state.doc.firstChild!;
    expect(table.attrs.contentFitColumns).toBe(true);
    expect(tableWidths()).toEqual([[88], [320]]);
    expect(table.lastChild?.lastChild?.attrs.colwidth).toEqual([320]);
    const domTable = editor.view.dom.querySelector("table")!;
    expect(domTable.hasAttribute("data-content-fit-columns")).toBe(true);
    expect(domTable.style.width).toBe("408px");
    expect(editor.getHTML()).toContain("data-content-fit-columns");
  });

  it("gives a long explanation the spare width, but only as much as it needs", () => {
    createEditor([{ type: "paragraph" }], 1);
    Object.defineProperty(editor.view.dom, "clientWidth", { value: 721 });
    pastePlainText(contentTable);
    expect(tableWidths()).toEqual([[88], [632]]);
    expect(editor.view.dom.querySelector("table")?.style.width).toBe("720px");

    createEditor([{ type: "paragraph" }], 1);
    Object.defineProperty(editor.view.dom, "clientWidth", { value: 721 });
    pastePlainText(
      [
        "| 状态 | 说明 |",
        "| --- | --- |",
        `| 完成 | ${"长".repeat(24)} |`,
      ].join("\n"),
    );
    expect(tableWidths()).toEqual([[88], [400]]);
  });

  it("uses the same layout when the user refits an existing table", () => {
    createEditor([{ type: "paragraph" }], 1);
    pastePlainText(contentTable);
    expect(tableWidths()).toEqual([[88], [320]]);

    Object.defineProperty(editor.view.nodeDOM(0)!, "clientWidth", {
      value: 721,
    });
    expect(fitExistingTableColumns(editor, 0)).toBe(true);
    expect(tableWidths()).toEqual([[88], [632]]);
  });

  it("shares spare width between columns with long content", () => {
    createEditor([{ type: "paragraph" }], 1);
    Object.defineProperty(editor.view.dom, "clientWidth", { value: 1001 });
    pastePlainText(
      [
        "| 状态 | 说明 | 备注 |",
        "| --- | --- | --- |",
        `| 完成 | ${longText} | ${longText} |`,
      ].join("\n"),
    );
    expect(tableWidths()).toEqual([[88], [456], [456]]);
  });

  it("fits a crowded table without taking space from the other columns", () => {
    createEditor([{ type: "paragraph" }], 1);
    Object.defineProperty(editor.view.dom, "clientWidth", { value: 721 });
    pastePlainText(
      [
        "| 状态 | 编号 | 部门 | 地点 | 优先级 | 说明 |",
        "| --- | --- | --- | --- | --- | --- |",
        `| 完成 | 12 | 产品 | 远程 | 高 | ${longText} |`,
      ].join("\n"),
    );
    expect(tableWidths()).toEqual([[88], [88], [88], [88], [88], [280]]);
  });

  it("does not spend spare width on a long URL or a single outlier among several rows", () => {
    createEditor([{ type: "paragraph" }], 1);
    Object.defineProperty(editor.view.dom, "clientWidth", { value: 1001 });
    pastePlainText(
      [
        "| 状态 | 说明 | 参考 |",
        "| --- | --- | --- |",
        `| 完成 | ${longText} | https://example.com/${"long-path-".repeat(20)} |`,
        "| 完成 | 正常 | 无 |",
      ].join("\n"),
    );
    expect(tableWidths()).toEqual([[88], [320], [320]]);
  });

  it("shrinks to the editor content width without shrinking columns below 88px", () => {
    createEditor([{ type: "paragraph" }], 1);
    Object.defineProperty(editor.view.dom, "clientWidth", { value: 330 });
    editor.view.dom.style.paddingLeft = "15px";
    editor.view.dom.style.paddingRight = "15px";
    pastePlainText(contentTable);
    expect(tableWidths()).toEqual([[88], [211]]);

    createEditor([{ type: "paragraph" }], 1);
    Object.defineProperty(editor.view.dom, "clientWidth", { value: 160 });
    pastePlainText(contentTable);
    expect(tableWidths()).toEqual([[88], [88]]);
  });

  it("ignores an unusually long cell when most values are short, and fits more than one pasted table", () => {
    createEditor([{ type: "paragraph" }], 1);
    pastePlainText(
      [
        "| 状态 | 说明 |",
        "| --- | --- |",
        "| 完成 | 正常 |",
        "| 完成 | 正常 |",
        "| 完成 | 正常 |",
        "| 完成 | 正常 |",
        `| 完成 | ${longText} |`,
        "",
        contentTable,
      ].join("\n"),
    );

    expect(tableWidths()).toEqual([[88], [88]]);
    expect(
      editor.state.doc.child(1).firstChild?.lastChild?.attrs.colwidth,
    ).toEqual([320]);
  });

  it("preserves explicit source widths", () => {
    createEditor([{ type: "paragraph" }], 1);
    pastePlainText(
      `<table><tr><td width="420">${longText}</td><td width="110">完成</td></tr></table>`,
    );
    expect(tableWidths()).toEqual([[420], [110]]);
    expect(editor.state.doc.firstChild?.attrs.contentFitColumns).toBe(false);
  });

  it("leaves an existing empty table alone until the user asks to fit it, and supports undo", () => {
    createEditor([{ type: "paragraph" }], 1);
    editor.commands.insertTable({ rows: 2, cols: 2, withHeaderRow: true });
    expect(editor.state.doc.firstChild?.attrs.contentFitColumns).toBe(false);
    expect(tableWidths()).toEqual([null, null]);

    expect(fitExistingTableColumns(editor, 0)).toBe(true);
    expect(tableWidths()).toEqual([[88], [88]]);
    expect(editor.commands.undo()).toBe(true);
    expect(editor.state.doc.firstChild?.attrs.contentFitColumns).toBe(false);
    expect(tableWidths()).toEqual([null, null]);
  });

  it("keeps manual widths on edits and only recalculates on demand", () => {
    createEditor([{ type: "paragraph" }], 1);
    pastePlainText(
      '<table><tr><td colspan="2">合并标题</td></tr><tr><td>完成</td><td>说明</td></tr></table>',
    );
    editor.commands.setTextSelection(4);
    editor.commands.insertContent("手动编辑");
    expect(tableWidths()).toEqual([[88, 88]]);

    const table = editor.state.doc.firstChild!;
    const row = table.firstChild!;
    const secondCellPos =
      1 + row.nodeSize + 1 + table.lastChild!.firstChild!.nodeSize;
    editor.view.dispatch(
      editor.state.tr
        .setNodeAttribute(2, "colwidth", [88, 420])
        .setNodeAttribute(secondCellPos, "colwidth", [420]),
    );
    editor.commands.insertContent("继续编辑");
    expect(tableWidths()).toEqual([[88, 420]]);
    createEditor(editor.getJSON().content!, 4);
    expect(tableWidths()).toEqual([[88, 420]]);
    expect(editor.view.dom.querySelector("table")?.style.width).toBe("508px");

    expect(fitExistingTableColumns(editor, 0)).toBe(true);
    expect(tableWidths()).toEqual([[88, 88]]);
    expect(editor.state.selection.$from.parent.textContent).toContain(
      "继续编辑",
    );
  });

  function nestedTableJson() {
    return {
      type: "table",
      content: [
        {
          type: "tableRow",
          content: [
            {
              type: "tableCell",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "外层" }],
                },
              ],
            },
            {
              type: "tableCell",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "说明" }],
                },
                {
                  type: "table",
                  content: [
                    {
                      type: "tableRow",
                      content: [
                        {
                          type: "tableHeader",
                          content: [
                            {
                              type: "paragraph",
                              content: [{ type: "text", text: "模块" }],
                            },
                          ],
                        },
                        {
                          type: "tableHeader",
                          content: [
                            {
                              type: "paragraph",
                              content: [{ type: "text", text: "说明" }],
                            },
                          ],
                        },
                      ],
                    },
                    {
                      type: "tableRow",
                      content: [
                        {
                          type: "tableCell",
                          content: [
                            {
                              type: "paragraph",
                              content: [{ type: "text", text: "短" }],
                            },
                          ],
                        },
                        {
                          type: "tableCell",
                          content: [
                            {
                              type: "paragraph",
                              content: [{ type: "text", text: longText }],
                            },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
  }

  it("fits nested tables inner first and sizes the outer column for them", () => {
    createEditor([{ type: "paragraph" }], 1);
    Object.defineProperty(editor.view.dom, "clientWidth", { value: 721 });
    const table = editor.schema.nodeFromJSON(nestedTableJson());
    const fitted = fitPastedTableColumns(Fragment.from(table), editor.view.dom);
    const outer = fitted.firstChild!;
    const cells = outer.firstChild!.content.content;
    expect(outer.attrs.contentFitColumns).toBe(true);
    expect(cells.map((cell) => cell.attrs.colwidth)).toEqual([[88], [440]]);
    const inner = cells[1].child(1);
    expect(inner.type.name).toBe("table");
    expect(inner.attrs.contentFitColumns).toBe(true);
    expect(
      inner.firstChild!.content.content.map((cell) => cell.attrs.colwidth),
    ).toEqual([[88], [320]]);
  });

  it("refits an existing nested table and updates inner columns before outer ones", () => {
    createEditor([nestedTableJson() as JSONContent], 1);
    Object.defineProperty(editor.view.nodeDOM(0)!, "clientWidth", {
      value: 721,
    });

    expect(fitExistingTableColumns(editor, 0)).toBe(true);
    const outer = editor.state.doc.firstChild!;
    const cells = outer.firstChild!.content.content;
    expect(outer.attrs.contentFitColumns).toBe(true);
    expect(cells.map((cell) => cell.attrs.colwidth)).toEqual([[88], [440]]);
    const inner = cells[1].child(1);
    expect(inner.attrs.contentFitColumns).toBe(true);
    expect(
      inner.firstChild!.content.content.map((cell) => cell.attrs.colwidth),
    ).toEqual([[88], [320]]);

    expect(editor.commands.undo()).toBe(true);
    const reverted = editor.state.doc.firstChild!;
    expect(reverted.attrs.contentFitColumns).toBe(false);
    expect(
      reverted.firstChild!.content.content[1].child(1).attrs.contentFitColumns,
    ).toBe(false);
  });
});
