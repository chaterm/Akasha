import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { Color } from "@tiptap/extension-color";
import { TextStyle, Selection } from "@docmost/editor-ext";
import { TextSelection } from "@tiptap/pm/state";
import { useState } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ColorSelector } from "./color-selector";

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key }),
  };
});

const RED = "#E00000";
const BLUE = "#2563EB";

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
            {
              type: "text",
              text: "red ",
              marks: [{ type: "textStyle", attrs: { color: RED } }],
            },
            {
              type: "text",
              text: "blue",
              marks: [{ type: "textStyle", attrs: { color: BLUE } }],
            },
          ],
        },
      ],
    },
  });

  editor.view.dom.focus();
  editor.view.dispatch(
    editor.state.tr.setSelection(
      TextSelection.create(editor.state.doc, 1, editor.state.doc.content.size - 1),
    ),
  );

  return editor;
}

function Harness({ editor }: { editor: Editor }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <MantineProvider>
      <ColorSelector editor={editor} isOpen={isOpen} setIsOpen={setIsOpen} />
    </MantineProvider>
  );
}

const trigger = () => screen.getByRole("button", { name: "Text color" });

const fakeSelectionSpans = (editor: Editor) =>
  editor.view.dom.querySelectorAll(".selection").length;

describe("ColorSelector focus handling", () => {
  beforeAll(() => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  it("does not pull focus out of the editor when opened by pointer", async () => {
    const editor = createEditor();
    render(<Harness editor={editor} />);

    fireEvent.pointerDown(trigger());
    fireEvent.mouseDown(trigger());
    fireEvent.click(trigger(), { detail: 1 });

    await screen.findByText("Highlight color");

    expect(document.querySelectorAll('[data-color-grid="text"]').length).toBe(
      10,
    );
    expect(document.querySelector("[data-autofocus]")).toBeNull();
    const dropdown = screen.getByText("Highlight color").closest("[role=dialog]");
    expect(dropdown).not.toBeNull();
    expect(dropdown.contains(document.activeElement)).toBe(false);
    expect(document.activeElement).toBe(editor.view.dom);
    expect(editor.isFocused).toBe(true);
    expect(fakeSelectionSpans(editor)).toBe(0);

    editor.destroy();
  });

  it("autofocuses the first swatch when opened without a pointer", async () => {
    const editor = createEditor();
    render(<Harness editor={editor} />);

    fireEvent.click(trigger(), { detail: 0 });

    await screen.findByText("Highlight color");

    await waitFor(() => {
      expect(document.activeElement).toBe(
        document.querySelector("[data-autofocus]"),
      );
    });

    editor.destroy();
  });

  it("keeps the native selection while the editor stays focused", () => {
    const editor = createEditor();

    expect(editor.isFocused).toBe(true);
    expect(fakeSelectionSpans(editor)).toBe(0);

    editor.view.dom.blur();
    editor.view.dispatch(editor.state.tr.setMeta("nudge", true));

    expect(fakeSelectionSpans(editor)).toBe(2);

    editor.destroy();
  });
});
