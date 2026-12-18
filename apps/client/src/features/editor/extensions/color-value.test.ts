import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { Color, Highlight, TextStyle, normalizeColorValue } from "@docmost/editor-ext";
import { describe, expect, it } from "vitest";

function createEditor() {
  const element = document.createElement("div");
  document.body.appendChild(element);

  return new Editor({
    element,
    extensions: [
      StarterKit,
      TextStyle,
      Color,
      Highlight.configure({ multicolor: true }),
    ],
    content: { type: "doc", content: [{ type: "paragraph" }] },
  });
}

const htmlForColor = (color: string) => {
  const editor = createEditor();

  editor.commands.setContent({
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "x", marks: [{ type: "textStyle", attrs: { color } }] },
        ],
      },
    ],
  });

  const html = editor.getHTML();
  editor.destroy();
  return html;
};

describe("normalizeColorValue", () => {
  it("accepts the hex shapes a picker produces", () => {
    expect(normalizeColorValue("#2563EB")).toBe("#2563eb");
    expect(normalizeColorValue("  #abc ")).toBe("#abc");
    expect(normalizeColorValue("#12345678")).toBe("#12345678");
  });

  it("keeps functional and keyword colors that already exist in documents", () => {
    expect(normalizeColorValue("rgb(37, 99, 235)")).toBe("rgb(37, 99, 235)");
    expect(normalizeColorValue("rgba(0,0,0,.5)")).toBe("rgba(0,0,0,.5)");
    expect(normalizeColorValue("rebeccapurple")).toBe("rebeccapurple");
  });

  it("rejects values that would append extra declarations", () => {
    expect(
      normalizeColorValue("red; position: fixed; inset: 0; z-index: 9999"),
    ).toBeNull();
    expect(normalizeColorValue("red;background:url(https://evil.test/x)")).toBeNull();
    expect(normalizeColorValue("}body{display:none")).toBeNull();
  });

  it("rejects empty and non-string values", () => {
    expect(normalizeColorValue("")).toBeNull();
    expect(normalizeColorValue("   ")).toBeNull();
    expect(normalizeColorValue(null)).toBeNull();
    expect(normalizeColorValue(42)).toBeNull();
  });
});

describe("Color mark rendering", () => {
  it("renders a valid custom color", () => {
    expect(htmlForColor("#0F766E")).toContain("color: #0f766e");
  });

  it("drops a color carrying extra declarations", () => {
    const html = htmlForColor("red; position: fixed; inset: 0");
    expect(html).not.toContain("position");
    expect(html).not.toContain("inset");
  });

  it("round-trips a custom color through HTML", () => {
    const editor = createEditor();
    editor.commands.setContent('<p><span style="color: #0f766e">x</span></p>');

    expect(editor.getAttributes("textStyle").color).toBe("#0f766e");

    editor.destroy();
  });

  it("does not parse a style-attribute color that smuggles declarations", () => {
    const editor = createEditor();
    editor.commands.setContent(
      '<p><span style="color: red; position: fixed">x</span></p>',
    );

    expect(editor.getHTML()).not.toContain("position");

    editor.destroy();
  });
});
