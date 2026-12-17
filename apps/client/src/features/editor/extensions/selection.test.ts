import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { Color } from "@tiptap/extension-color";
import { Selection, TextStyle } from "@docmost/editor-ext";
import { TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";

const colored = (text: string, color: string) => ({
  type: "text",
  text,
  marks: [{ type: "textStyle", attrs: { color } }],
});

function createEditor() {
  const element = document.createElement("div");
  document.body.appendChild(element);

  const editor = new Editor({
    element,
    extensions: [StarterKit, TextStyle, Color, Selection],
    content: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            colored("red", "#E00000"),
            colored("blue", "#2563EB"),
            { type: "text", text: "plain" },
          ],
        },
      ],
    },
  });

  editor.view.dispatch(
    editor.state.tr.setSelection(
      TextSelection.create(
        editor.state.doc,
        1,
        editor.state.doc.content.size - 1,
      ),
    ),
  );

  return editor;
}

const boxes = (editor: Editor) =>
  editor.view.dom.querySelectorAll(".selection").length;

const nudge = (editor: Editor) =>
  editor.view.dispatch(editor.state.tr.setMeta("nudge", true));

describe("Selection fake-selection decoration", () => {
  it("paints the fake selection only while the editor DOM is blurred", () => {
    const editor = createEditor();

    editor.view.dom.focus();
    nudge(editor);
    expect(boxes(editor)).toBe(0);

    editor.view.dom.blur();
    nudge(editor);
    expect(boxes(editor)).toBe(3);

    editor.destroy();
  });

  it("does not paint on top of the native selection when isFocused goes stale", () => {
    const editor = createEditor();

    editor.view.dom.focus();
    editor.isFocused = false;
    nudge(editor);

    expect(editor.view.dom.ownerDocument.activeElement).toBe(editor.view.dom);
    expect(boxes(editor)).toBe(0);

    editor.destroy();
  });

  it("drops the fake selection as soon as the selection collapses", () => {
    const editor = createEditor();

    editor.view.dom.blur();
    nudge(editor);
    expect(boxes(editor)).toBe(3);

    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1)),
    );
    expect(boxes(editor)).toBe(0);

    editor.destroy();
  });
});
