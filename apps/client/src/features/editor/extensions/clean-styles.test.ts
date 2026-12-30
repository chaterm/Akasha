import { Color, Highlight, TextStyle } from "@docmost/editor-ext";
import { Editor, type JSONContent } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { TextSelection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it } from "vitest";
import { CleanStyles } from "./clean-styles";

const RED = "#e00000";

let editor: Editor | undefined;

function createEditor(content: JSONContent[] = [{ type: "paragraph" }]) {
  editor?.destroy();
  const element = document.createElement("div");
  document.body.appendChild(element);
  editor = new Editor({
    element,
    extensions: [
      StarterKit,
      TextStyle,
      Color,
      Highlight.configure({ multicolor: true }),
      CleanStyles,
    ],
    content: { type: "doc", content },
  });
  editor.commands.setTextSelection(editor.state.doc.content.size - 1);
  return editor;
}

function pasteHtml(html: string) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: {
      getData: (type: string) => (type === "text/html" ? html : ""),
    },
  });
  editor!.view.dom.dispatchEvent(event);
}

function colorsOf() {
  const colors: (string | null)[] = [];
  editor!.state.doc.descendants((node) => {
    if (!node.isText) {
      return true;
    }
    const mark = node.marks.find((m) => m.type.name === "textStyle");
    colors.push((mark?.attrs.color as string) ?? null);
    return false;
  });
  return colors;
}

function copyHtml(text: string, color = RED) {
  createEditor([
    {
      type: "paragraph",
      content: [
        { type: "text", text, marks: [{ type: "textStyle", attrs: { color } }] },
      ],
    },
  ]);
  editor!.commands.setTextSelection({ from: 1, to: 1 + text.length });
  const slice = editor!.state.selection.content();
  const { dom } = editor!.view.serializeForClipboard(slice);
  const wrapper = document.createElement("div");
  wrapper.appendChild(dom);
  return wrapper.innerHTML;
}

afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

describe("cleanStyles transformPastedHTML", () => {
  it("keeps the text color produced by copying from the editor", () => {
    const copied = copyHtml("colored");
    expect(copied).toContain("color");

    createEditor();
    pasteHtml(copied);

    expect(colorsOf()).toEqual([RED]);
  });

  it("keeps the color when pasting foreign styled HTML", () => {
    createEditor();
    pasteHtml(
      '<p style="font-family: Arial; margin: 4px"><span style="font-weight: bold; color: rgb(15, 118, 110)">text</span></p>',
    );

    expect(colorsOf()).toEqual(["rgb(15, 118, 110)"]);
    expect(editor!.view.dom.innerHTML).not.toContain("font-family");
    expect(editor!.view.dom.innerHTML).not.toContain("font-weight");
    expect(editor!.view.dom.innerHTML).not.toContain("margin");
  });

  it("keeps single-quoted colors and the last valid declaration", () => {
    createEditor();
    pasteHtml(
      `<p><span style='color: ${RED}; background-color: yellow; color: #008a00'>text</span></p>`,
    );

    expect(colorsOf()).toEqual(["#008a00"]);
  });

  it("drops style declarations that smuggle extra css with the color", () => {
    createEditor();
    pasteHtml(
      '<p><span style="color: red; position: fixed; inset: 0; z-index: 9999">text</span></p>',
    );

    expect(colorsOf()).toEqual(["red"]);
    expect(editor!.view.dom.innerHTML).not.toContain("position");
    expect(editor!.view.dom.innerHTML).not.toContain("z-index");
  });

  it("drops color values that are not plain css colors", () => {
    createEditor();
    pasteHtml(
      '<p><span style="color: url(javascript:alert(1)); font-size: 40px">text</span></p>',
    );

    expect(colorsOf()).toEqual([null]);
    expect(editor!.view.dom.querySelector("[style]")).toBeNull();
  });

  it("does not treat background-color as a text color", () => {
    createEditor();
    pasteHtml('<p><span style="background-color: yellow">text</span></p>');

    expect(colorsOf()).toEqual([null]);
    expect(editor!.view.dom.querySelector("[style]")).toBeNull();
  });

  it("drops css-wide color keywords such as inherit", () => {
    for (const keyword of [
      "inherit",
      "initial",
      "unset",
      "revert",
      "currentColor",
    ]) {
      createEditor();
      pasteHtml(`<p><span style="color: ${keyword}">text</span></p>`);

      expect(colorsOf()).toEqual([null]);
      expect(editor!.view.dom.querySelector("[style]")).toBeNull();
    }
  });

  it("still preserves highlight colors", () => {
    createEditor();
    pasteHtml(
      '<p><mark data-color="#faf594" style="background-color: #faf594; color: inherit">text</mark></p>',
    );

    const mark = editor!.state.doc.firstChild?.firstChild?.marks.find(
      (m) => m.type.name === "highlight",
    );
    expect(mark?.attrs.color).toBe("#faf594");
  });

  it("leaves HTML without styles untouched", () => {
    createEditor();
    pasteHtml("<p><strong>bold</strong> text</p>");

    expect(editor!.getText()).toBe("bold text");
    expect(editor!.view.dom.querySelector("strong")).not.toBeNull();
  });
});
