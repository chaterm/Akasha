import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { Color } from "@tiptap/extension-color";
import { TextStyle, Selection } from "@docmost/editor-ext";
import { TextSelection } from "@tiptap/pm/state";
import { useState } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
      TextSelection.create(
        editor.state.doc,
        1,
        editor.state.doc.content.size - 1,
      ),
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

// Whole selection carries one color, unlike createEditor's red+blue mix.
function createUniformEditor(color: string) {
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
              text: "uniform",
              marks: [{ type: "textStyle", attrs: { color } }],
            },
          ],
        },
      ],
    },
  });

  editor.view.dom.focus();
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

const trigger = () => screen.getByRole("button", { name: "Text color" });

// jsdom has no layout, so floating-ui cannot measure the dropdown and Mantine
// leaves it `display: none`. Role queries filter that out unless we opt in.
const panelButton = (name: string) =>
  screen.getByRole("button", { name, hidden: true }) as HTMLButtonElement;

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
      11,
    );
    expect(document.querySelector("[data-autofocus]")).toBeNull();
    const dropdown = screen
      .getByText("Highlight color")
      .closest("[role=dialog]");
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

describe("ColorSelector editor lifecycle", () => {
  it("renders nothing after the editor has been destroyed", () => {
    const editor = createEditor();
    editor.destroy();

    render(<Harness editor={editor} />);

    expect(screen.queryByRole("button", { name: "Text color" })).toBeNull();
  });
});

const openPanel = async () => {
  fireEvent.pointerDown(trigger());
  fireEvent.click(trigger(), { detail: 1 });
  await screen.findByText("Highlight color");
};

const openTextPicker = async () => {
  await openPanel();
  const cells = document.querySelectorAll('[data-color-grid="text"]');
  fireEvent.click(cells[cells.length - 1]);
  return screen.findByLabelText("Color value");
};

describe("ColorSelector custom color picker", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("adds a More colors cell to both grids", async () => {
    const editor = createEditor();
    render(<Harness editor={editor} />);

    await openPanel();

    expect(document.querySelectorAll('[data-color-grid="text"]').length).toBe(
      11,
    );
    expect(
      document.querySelectorAll('[data-color-grid="highlight"]').length,
    ).toBe(11);
    expect(screen.getAllByLabelText("More colors").length).toBe(2);

    editor.destroy();
  });

  it("applies a hex typed into the picker to the selection", async () => {
    const editor = createEditor();
    render(<Harness editor={editor} />);

    const input = await openTextPicker();
    fireEvent.change(input, { target: { value: "#0F766E" } });
    fireEvent.click(panelButton("Apply"));

    await waitFor(() => {
      expect(editor.getAttributes("textStyle").color).toBe("#0f766e");
    });
    expect(editor.getHTML()).toContain("color: #0f766e");

    editor.destroy();
  });

  it.each([
    ["rgb(15, 118, 110)", "#0f766e"],
    ["rgb(15 118 110)", "#0f766e"],
    ["hsl(180, 50%, 40%)", "#339999"],
    ["rebeccapurple", "#663399"],
    ["rgba(0, 0, 0, 0.5)", "#000000"],
  ])("accepts %s and stores it as %s", async (typed, stored) => {
    const editor = createEditor();
    render(<Harness editor={editor} />);

    const input = await openTextPicker();
    fireEvent.change(input, { target: { value: typed } });
    fireEvent.click(panelButton("Apply"));

    await waitFor(() =>
      expect(editor.getAttributes("textStyle").color).toBe(stored),
    );

    editor.destroy();
  });

  it("normalizes what was typed back into the field so the result is visible", async () => {
    const editor = createEditor();
    render(<Harness editor={editor} />);

    const input = (await openTextPicker()) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "rebeccapurple" } });
    fireEvent.blur(input);

    await waitFor(() => expect(input.value).toBe("#663399"));

    editor.destroy();
  });

  it("lets the color field take mouse focus while swatches keep it in the editor", async () => {
    const editor = createEditor();
    render(<Harness editor={editor} />);

    const input = await openTextPicker();

    // fireEvent returns false when a handler called preventDefault. A canceled
    // mousedown stops the browser focusing the input, which made the field
    // impossible to type into.
    expect(fireEvent.mouseDown(input)).toBe(true);
    expect(fireEvent.mouseDown(panelButton("Apply"))).toBe(false);

    fireEvent.click(screen.getByLabelText("Back"));
    await screen.findByText("Highlight color");

    const swatch = document.querySelector('[data-color-grid="text"]');
    expect(fireEvent.mouseDown(swatch)).toBe(false);

    editor.destroy();
  });

  it("keeps the dropdown inside the editor container so a blur cannot close it", async () => {
    const editor = createEditor();
    render(<Harness editor={editor} />);

    const input = await openTextPicker();
    const container = editor.view.dom.parentElement;

    expect(container).not.toBeNull();
    expect(container.contains(input)).toBe(true);

    editor.destroy();
  });

  it("refuses a hex that smuggles extra declarations", async () => {
    const editor = createEditor();
    render(<Harness editor={editor} />);

    const input = await openTextPicker();
    fireEvent.change(input, { target: { value: "red; position: fixed" } });

    expect(panelButton("Apply").disabled).toBe(true);

    editor.destroy();
  });

  it("surfaces an applied color on the first layer and applies it in one click", async () => {
    const editor = createEditor();
    const view = render(<Harness editor={editor} />);

    const input = await openTextPicker();
    fireEvent.change(input, { target: { value: "#0F766E" } });
    fireEvent.click(panelButton("Apply"));

    await waitFor(() =>
      expect(editor.getAttributes("textStyle").color).toBe("#0f766e"),
    );

    view.unmount();
    const editor2 = createEditor();
    render(<Harness editor={editor2} />);
    await openPanel();

    await screen.findByText("Custom colors");
    const recent = document.querySelector<HTMLElement>(
      '[data-recent-color="#0f766e"]',
    );
    expect(recent).not.toBeNull();

    fireEvent.click(recent);

    await waitFor(() =>
      expect(editor2.getAttributes("textStyle").color).toBe("#0f766e"),
    );

    editor2.destroy();
  });

  it("keeps the palette cell last as recents grow", async () => {
    localStorage.setItem(
      "editor-recent-text-colors",
      JSON.stringify(["#0f766e", "#7c2d12"]),
    );

    const editor = createEditor();
    render(<Harness editor={editor} />);
    await openPanel();

    const cells = [...document.querySelectorAll('[data-color-grid="text"]')];
    expect(cells.length).toBe(13);
    expect(cells[10].getAttribute("data-recent-color")).toBe("#0f766e");
    expect(cells[11].getAttribute("data-recent-color")).toBe("#7c2d12");
    expect(cells[12].getAttribute("aria-label")).toBe("More colors");

    editor.destroy();
  });

  it("returns to the grids from the back arrow without touching the document", async () => {
    const editor = createEditor();
    render(<Harness editor={editor} />);

    const before = editor.getHTML();
    await openTextPicker();
    fireEvent.click(screen.getByLabelText("Back"));

    await screen.findByText("Highlight color");
    expect(editor.getHTML()).toBe(before);

    editor.destroy();
  });

  it("previews the drafted color before it is applied", async () => {
    const editor = createEditor();
    render(<Harness editor={editor} />);

    const input = await openTextPicker();
    fireEvent.change(input, { target: { value: "#0F766E" } });

    const sample = screen.getByText("Sample text");
    expect(sample.style.color).toBe("rgb(15, 118, 110)");
    expect(editor.getAttributes("textStyle").color).not.toBe("#0f766e");

    editor.destroy();
  });

  it("marks no swatch active when the selection spans several colors", async () => {
    const editor = createEditor();
    render(<Harness editor={editor} />);

    await openPanel();

    const pressed = [
      ...document.querySelectorAll('[data-color-grid="text"]'),
    ].filter((cell) => cell.getAttribute("aria-pressed") === "true");
    expect(pressed).toHaveLength(0);
    expect(screen.getAllByText("Mixed").length).toBeGreaterThan(0);
    expect(trigger().getAttribute("data-mixed")).toBe("true");

    editor.destroy();
  });

  it("marks the matching swatch active when the selection is one color", async () => {
    const editor = createUniformEditor(BLUE);
    render(<Harness editor={editor} />);

    await openPanel();

    const blue = document.querySelector('[aria-label="Blue"]');
    expect(blue?.getAttribute("aria-pressed")).toBe("true");
    expect(trigger().getAttribute("data-mixed")).toBeNull();

    editor.destroy();
  });

  it("keeps a built-in color typed into the picker out of the custom list", async () => {
    const editor = createEditor();
    render(<Harness editor={editor} />);

    const input = await openTextPicker();
    fireEvent.change(input, { target: { value: BLUE } });
    fireEvent.click(panelButton("Apply"));

    await waitFor(() =>
      expect(editor.getAttributes("textStyle").color).toBe("#2563eb"),
    );

    await openPanel();
    expect(document.querySelector('[data-recent-color="#2563eb"]')).toBeNull();
    expect(screen.queryByText("Custom colors")).toBeNull();

    editor.destroy();
  });

  it("does not let built-in colors consume the custom color slots", async () => {
    const editor = createEditor();
    render(<Harness editor={editor} />);

    const input = await openTextPicker();
    fireEvent.change(input, { target: { value: BLUE } });
    fireEvent.click(panelButton("Apply"));

    // The read-side filter already hides built-ins, so this asserts the
    // storage itself stays custom-only rather than the rendered grid.
    expect(
      JSON.parse(localStorage.getItem("editor-recent-text-colors") ?? "[]"),
    ).not.toContain("#2563eb");

    editor.destroy();
  });

  it("drops built-in colors already stored as custom", async () => {
    localStorage.setItem(
      "editor-recent-text-colors",
      JSON.stringify(["#2563eb", "#0f766e"]),
    );

    const editor = createEditor();
    render(<Harness editor={editor} />);
    await openPanel();

    expect(document.querySelector('[data-recent-color="#2563eb"]')).toBeNull();
    expect(
      document.querySelector('[data-recent-color="#0f766e"]'),
    ).not.toBeNull();

    editor.destroy();
  });

  it("does not present the palette cell as an active color", async () => {
    const editor = createUniformEditor("#0f766e");
    render(<Harness editor={editor} />);

    await openPanel();

    const palette = screen.getAllByLabelText("More colors")[0];
    expect(palette.getAttribute("aria-pressed")).toBeNull();
    expect(palette.getAttribute("aria-haspopup")).toBe("dialog");

    editor.destroy();
  });
});
