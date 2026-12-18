import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { Color } from "@tiptap/extension-color";
import { TableKit } from "@tiptap/extension-table";
import { TextStyle } from "@docmost/editor-ext";
import { TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";

const RED = "#E00000";

function createEditor(content: object[]) {
  const element = document.createElement("div");
  document.body.appendChild(element);

  return new Editor({
    element,
    extensions: [StarterKit, TableKit, TextStyle, Color],
    content: { type: "doc", content },
  });
}

const colored = (text: string) => ({
  type: "text",
  text,
  marks: [{ type: "textStyle", attrs: { color: RED } }],
});

const cell = (text: string) => ({
  type: "tableCell",
  content: [{ type: "paragraph", content: [colored(text)] }],
});

const tableWith = (texts: string[]) => ({
  type: "table",
  content: [{ type: "tableRow", content: texts.map(cell) }],
});

function colorsOf(editor: Editor) {
  const colors: (string | null)[] = [];

  editor.state.doc.descendants((node) => {
    if (!node.isText) {
      return true;
    }

    const mark = node.marks.find((m) => m.type.name === "textStyle");
    colors.push((mark?.attrs.color as string) ?? null);
    return false;
  });

  return colors;
}

function selectText(editor: Editor, text: string) {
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

  editor.view.dispatch(
    editor.state.tr.setSelection(
      TextSelection.create(editor.state.doc, from, from + text.length),
    ),
  );
}

describe("unsetColor", () => {
  it("only clears the selected cell text inside a table", () => {
    const editor = createEditor([
      { type: "paragraph", content: [colored("before")] },
      tableWith(["one", "two"]),
      { type: "paragraph", content: [colored("after")] },
    ]);

    selectText(editor, "one");
    editor.commands.unsetColor();

    expect(colorsOf(editor)).toEqual([RED, null, RED, RED]);

    editor.destroy();
  });

  it("clears only part of a text node when the selection is partial", () => {
    const editor = createEditor([
      { type: "paragraph", content: [colored("abcdef")] },
    ]);

    selectText(editor, "abcdef");
    editor.view.dispatch(
      editor.state.tr.setSelection(
        TextSelection.create(editor.state.doc, 2, 4),
      ),
    );
    editor.commands.unsetColor();

    expect(colorsOf(editor)).toEqual([RED, null, RED]);

    editor.destroy();
  });

  it("leaves other colored text alone when clearing a whole paragraph", () => {
    const editor = createEditor([
      { type: "paragraph", content: [colored("first")] },
      { type: "paragraph", content: [colored("second")] },
    ]);

    selectText(editor, "first");
    editor.commands.unsetColor();

    expect(colorsOf(editor)).toEqual([null, RED]);

    editor.destroy();
  });

  it("drops the textStyle mark entirely once the color is cleared", () => {
    const editor = createEditor([
      { type: "paragraph", content: [colored("solo")] },
    ]);

    selectText(editor, "solo");
    editor.commands.unsetColor();

    expect(editor.state.doc.firstChild?.firstChild?.marks).toHaveLength(0);

    editor.destroy();
  });

  it("does not leave an empty textStyle stored mark at a collapsed cursor", () => {
    const editor = createEditor([
      { type: "paragraph", content: [colored("word")] },
    ]);

    editor.view.dispatch(
      editor.state.tr.setSelection(
        TextSelection.create(editor.state.doc, 3),
      ),
    );
    editor.commands.unsetColor();

    const stored = editor.state.storedMarks ?? [];
    expect(stored.filter((m) => m.type.name === "textStyle")).toHaveLength(0);
    expect(colorsOf(editor)).toEqual([RED]);

    editor.destroy();
  });
});

describe("removeEmptyTextStyle", () => {
  it("keeps colored text in the same table when called directly", () => {
    const editor = createEditor([tableWith(["one", "two"])]);

    selectText(editor, "one");
    editor.commands.removeEmptyTextStyle();

    expect(colorsOf(editor)).toEqual([RED, RED]);

    editor.destroy();
  });

  it("strips a textStyle mark that has no attributes left", () => {
    const editor = createEditor([
      {
        type: "paragraph",
        content: [
          { type: "text", text: "bare", marks: [{ type: "textStyle" }] },
        ],
      },
    ]);

    selectText(editor, "bare");
    editor.commands.removeEmptyTextStyle();

    expect(editor.state.doc.firstChild?.firstChild?.marks).toHaveLength(0);

    editor.destroy();
  });
});
