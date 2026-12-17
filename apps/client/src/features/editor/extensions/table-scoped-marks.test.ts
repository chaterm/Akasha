import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import { TextAlign } from "@tiptap/extension-text-align";
import { Color } from "@tiptap/extension-color";
import { Highlight, Indent, TextStyle } from "@docmost/editor-ext";
import { CellSelection } from "@tiptap/pm/tables";
import { TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";

const RED = "#E00000";
const YELLOW = "#faf594";

function createEditor(content: object[]) {
  const element = document.createElement("div");
  document.body.appendChild(element);

  return new Editor({
    element,
    extensions: [
      StarterKit,
      TableKit,
      TextStyle,
      Color,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Indent,
    ],
    content: { type: "doc", content },
  });
}

const marked = (text: string) => ({
  type: "text",
  text,
  marks: [
    { type: "textStyle", attrs: { color: RED } },
    { type: "highlight", attrs: { color: YELLOW } },
    { type: "bold" },
  ],
});

const cell = (text: string) => ({
  type: "tableCell",
  content: [
    {
      type: "paragraph",
      attrs: { textAlign: "right", indent: 2 },
      content: [marked(text)],
    },
  ],
});

const doc = () => [
  { type: "paragraph", content: [marked("outside")] },
  {
    type: "table",
    content: [{ type: "tableRow", content: [cell("target"), cell("sibling")] }],
  },
];

function snapshot(editor: Editor) {
  const rows: string[] = [];

  editor.state.doc.descendants((node) => {
    if (node.isText) {
      const color = node.marks.find((m) => m.type.name === "textStyle")?.attrs
        .color;
      const highlight = node.marks.find((m) => m.type.name === "highlight")
        ?.attrs.color;
      const bold = node.marks.some((m) => m.type.name === "bold");
      rows.push(`${node.text}|${color ?? "-"}|${highlight ?? "-"}|${bold}`);
      return false;
    }

    if (node.type.name === "paragraph") {
      rows.push(
        `p:${node.textContent}|${node.attrs.textAlign ?? "-"}|${node.attrs.indent ?? "-"}`,
      );
    }

    return true;
  });

  return rows;
}

function findText(editor: Editor, text: string) {
  let from: number | null = null;

  editor.state.doc.descendants((node, pos) => {
    if (from === null && node.isText && node.text === text) {
      from = pos;
    }
    return from === null;
  });

  if (from === null) {
    throw new Error(`text not found: ${text}`);
  }

  return { from, to: from + text.length };
}

function selectInCell(editor: Editor, text: string) {
  const { from, to } = findText(editor, text);
  editor.view.dispatch(
    editor.state.tr.setSelection(
      TextSelection.create(editor.state.doc, from, to),
    ),
  );
}

function untouched(before: string[], after: string[], changed: string[]) {
  const stable = (rows: string[]) =>
    rows.filter((row) => !changed.some((needle) => row.includes(needle)));

  return expect(stable(after)).toEqual(stable(before));
}

const commands: [string, (editor: Editor) => void][] = [
  ["unsetColor", (e) => e.chain().focus().unsetColor().run()],
  ["unsetHighlight", (e) => e.chain().focus().unsetHighlight().run()],
  ["unsetAllMarks", (e) => e.chain().focus().unsetAllMarks().run()],
  ["toggleBold", (e) => e.chain().focus().toggleBold().run()],
  ["setColor", (e) => e.chain().focus().setColor("#2563EB").run()],
  [
    "toggleHighlight",
    (e) => e.chain().focus().toggleHighlight({ color: "#98d8f2" }).run(),
  ],
  ["setTextAlign", (e) => e.chain().focus().setTextAlign("center").run()],
  ["outdent", (e) => e.chain().focus().outdent().run()],
];

describe("formatting stays inside the selected table cell", () => {
  commands.forEach(([name, run]) => {
    it(`${name} leaves the sibling cell and outer paragraph alone`, () => {
      const editor = createEditor(doc());
      selectInCell(editor, "target");
      const before = snapshot(editor);

      run(editor);

      untouched(before, snapshot(editor), ["target"]);

      editor.destroy();
    });
  });

  it("unsetColor on a CellSelection clears only the selected cells", () => {
    const editor = createEditor(doc());
    const { from } = findText(editor, "target");
    const $cell = editor.state.doc.resolve(from - 2);
    editor.view.dispatch(
      editor.state.tr.setSelection(new CellSelection($cell)),
    );

    editor.chain().focus().unsetColor().run();

    const after = snapshot(editor);
    expect(after.some((row) => row.startsWith("target|-|"))).toBe(true);
    expect(after.some((row) => row.startsWith(`sibling|${RED}|`))).toBe(true);
    expect(after.some((row) => row.startsWith(`outside|${RED}|`))).toBe(true);

    editor.destroy();
  });
});
