import { MantineProvider } from "@mantine/core";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { createStore, Provider } from "jotai";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SearchAndReplace } from "../../../../../../../packages/editor-ext/src/lib/search-and-replace";
import {
  sidebarFindHighlightAtom,
  sidebarFindSourceAtom,
} from "@/features/page/tree/atoms/sidebar-find-atoms";
import SearchAndReplaceDialog from "./search-and-replace-dialog";

vi.mock("@docmost/editor-ext", () => ({
  isEditorReady: (editor: Editor) => editor.isInitialized,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

let editor: Editor;

beforeEach(() => {
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: false,
    media,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  Element.prototype.scrollIntoView = vi.fn();
  editor = new Editor({
    extensions: [StarterKit, SearchAndReplace],
    content: "<p>正文 Release 有两处 Release。</p>",
  });
});

afterEach(() => {
  editor.destroy();
  vi.unstubAllGlobals();
});

async function openFind() {
  const store = createStore();
  const scrollTo = vi.fn();
  const source = {
    spaceSlug: "test",
    pages: [
      { id: "plan", label: "Release [计划]" },
      { id: "notes", label: "release 说明" },
    ],
    scrollTo,
  };
  store.set(sidebarFindSourceAtom, source);
  render(
    <MantineProvider env="test">
      <Provider store={store}>
        <MemoryRouter initialEntries={["/s/test/p/doc"]}>
          <Routes>
            <Route
              path="/s/:spaceSlug/p/:pageSlug"
              element={<SearchAndReplaceDialog editor={editor} />}
            />
          </Routes>
        </MemoryRouter>
      </Provider>
    </MantineProvider>,
  );
  await waitFor(() => expect(editor.isInitialized).toBe(true));
  act(() => document.dispatchEvent(new Event("openFindDialogFromEditor")));
  const input = await screen.findByRole("textbox", { name: "Find" });
  function type(value: string) {
    fireEvent.change(input, { target: { value } });
  }
  function step(shiftKey = false) {
    fireEvent.keyDown(input, { key: "Enter", shiftKey });
  }
  return { store, source, scrollTo, input, type, step };
}

describe("Ctrl+F with the space directory", () => {
  it("finds a literal sidebar-only title, scrolls to the row, and clears on Escape", async () => {
    const { store, scrollTo, input, type } = await openFind();
    type("[计划]");
    expect(screen.getByText("1/1")).toBeTruthy();
    expect(store.get(sidebarFindHighlightAtom)?.activeId).toBe("plan");
    expect(scrollTo).toHaveBeenLastCalledWith("plan");
    expect(editor.storage.searchAndReplace.results).toHaveLength(0);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(store.get(sidebarFindHighlightAtom)).toBeNull();
  });

  it("highlights every directory match as the query is typed, without pressing Enter", async () => {
    const { store, scrollTo, type, step } = await openFind();
    type("Release");
    expect(store.get(sidebarFindHighlightAtom)).toEqual({
      matchIds: new Set(["plan", "notes"]),
      activeId: null,
    });
    expect(scrollTo).not.toHaveBeenCalled();

    step(true);
    expect(store.get(sidebarFindHighlightAtom)).toEqual({
      matchIds: new Set(["plan", "notes"]),
      activeId: "notes",
    });
    expect(scrollTo).toHaveBeenLastCalledWith("notes");

    type("");
    expect(store.get(sidebarFindHighlightAtom)).toBeNull();
  });

  it("cycles between results in both directions without changing the editor selection", async () => {
    const { store, scrollTo, type, step } = await openFind();
    act(() => editor.commands.setTextSelection({ from: 2, to: 4 }));
    const originalSelection = editor.state.selection;
    type("Release");
    expect(screen.getByText("1/4")).toBeTruthy();
    step(true);
    expect(screen.getByText("4/4")).toBeTruthy();
    expect(scrollTo).toHaveBeenLastCalledWith("notes");
    step(true);
    expect(screen.getByText("3/4")).toBeTruthy();
    expect(scrollTo).toHaveBeenLastCalledWith("plan");
    step(true);
    expect(screen.getByText("2/4")).toBeTruthy();
    expect(editor.storage.searchAndReplace.resultIndex).toBe(1);
    expect(store.get(sidebarFindHighlightAtom)?.activeId).toBeNull();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "center",
    });
    expect(editor.state.selection.eq(originalSelection)).toBe(true);
    step();
    step();
    step();
    expect(screen.getByText("1/4")).toBeTruthy();
    expect(editor.storage.searchAndReplace.resultIndex).toBe(0);
    expect(editor.state.selection.eq(originalSelection)).toBe(true);
  });

  it("honors case matching and drops results when the sidebar closes or is for another space", async () => {
    const { store, source, type, input } = await openFind();
    type("release");
    expect(screen.getByText("1/4")).toBeTruthy();
    fireEvent.keyDown(input, { key: "c", altKey: true });
    expect(screen.getByText("1/1")).toBeTruthy();
    expect(store.get(sidebarFindHighlightAtom)?.activeId).toBe("notes");
    act(() => store.set(sidebarFindSourceAtom, null));
    expect(screen.getByText("Not found")).toBeTruthy();
    expect(store.get(sidebarFindHighlightAtom)).toBeNull();
    act(() =>
      store.set(sidebarFindSourceAtom, { ...source, spaceSlug: "other" }),
    );
    expect(screen.getByText("Not found")).toBeTruthy();
  });

  it("never replaces a directory title even when the active result is in the sidebar", async () => {
    const { store, type, step } = await openFind();
    type("Release");
    step(true);
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    const replace = screen.getByRole("textbox", { name: "Replace" });
    fireEvent.change(replace, { target: { value: "Updated" } });
    fireEvent.keyDown(replace, { key: "Enter" });
    expect(editor.getText()).toBe("正文 Release 有两处 Release。");
    fireEvent.click(screen.getByRole("button", { name: "Replace all" }));
    expect(editor.getText()).toBe("正文 Updated 有两处 Updated。");
    expect(store.get(sidebarFindSourceAtom)?.pages[0].label).toBe(
      "Release [计划]",
    );
    expect(screen.getByText("2/2")).toBeTruthy();
  });
});
