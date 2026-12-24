import { MantineProvider } from "@mantine/core";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { CustomCodeBlock } from "@docmost/editor-ext";
import { common, createLowlight } from "lowlight";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import CodeBlockView from "./code-block-view";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (value: string) => value }),
}));

vi.mock("@/features/editor/components/code-block/mermaid-view.tsx", () => ({
  default: () => {
    throw new Error("mermaid render failed");
  },
}));

const source = "flowchart TD\n  A[Start] --> B[Finish]";
const lowlight = createLowlight(common);
let currentEditor: Editor | null = null;

function CodeBlockHarness({ editable }: { editable: boolean }) {
  const editor = useEditor({
    editable,
    immediatelyRender: true,
    extensions: [
      StarterKit.configure({ codeBlock: false }),
      CustomCodeBlock.configure({ view: CodeBlockView, lowlight }),
    ],
    content: {
      type: "doc",
      content: [
        {
          type: "codeBlock",
          attrs: { language: "mermaid" },
          content: [{ type: "text", text: source }],
        },
      ],
    },
    onCreate: ({ editor }) => {
      currentEditor = editor;
    },
  });

  return <EditorContent editor={editor} />;
}

function visibleText(element: HTMLElement) {
  const clone = element.cloneNode(true) as HTMLElement;
  clone
    .querySelectorAll("[hidden], style")
    .forEach((invisible) => invisible.remove());
  return clone.textContent;
}

function countOccurrences(text: string, value: string) {
  return text.split(value).length - 1;
}

describe("CodeBlockView mermaid fallback", () => {
  beforeAll(() => {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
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

  afterEach(() => {
    cleanup();
    currentEditor = null;
  });

  it("shows the source once when the diagram fails in the editor", async () => {
    const view = render(
      <MantineProvider>
        <CodeBlockHarness editable />
      </MantineProvider>,
    );

    await waitFor(() =>
      expect(view.container.textContent).toContain("Mermaid diagram error:"),
    );

    act(() => {
      currentEditor.commands.setTextSelection({ from: 1, to: 1 });
    });

    await waitFor(() => {
      const text = visibleText(view.container);
      expect(countOccurrences(text, "flowchart TD")).toBe(1);
    });
  });
});
