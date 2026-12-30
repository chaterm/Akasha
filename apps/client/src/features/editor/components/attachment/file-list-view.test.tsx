import { Attachment, FileList, TiptapPdf } from "@docmost/editor-ext";
import { MantineProvider } from "@mantine/core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Editor, EditorContent } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AttachmentView from "./attachment-view";
import FileListView from "./file-list-view";

vi.mock("@/features/page/services/page-service", () => ({
  uploadFile: vi.fn(),
}));
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

let editor: Editor;

beforeEach(() => {
  vi.stubGlobal("matchMedia", (media: string) => ({
    media,
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  editor = new Editor({
    extensions: [
      StarterKit,
      TiptapPdf.extend({ addNodeView: () => null }),
      FileList.configure({ view: FileListView }),
      Attachment.configure({ view: AttachmentView }),
    ],
    content: {
      type: "doc",
      content: [
        {
          type: "fileList",
          content: ["first.pdf", "second.pdf"].map((name, index) => {
            const attachmentId = `01900000-0000-7000-8000-00000000000${index}`;
            return {
              type: "attachment",
              attrs: {
                name,
                attachmentId,
                url: `/api/files/${attachmentId}/${name}`,
              },
            };
          }),
        },
        { type: "paragraph" },
      ],
    },
  });
  render(
    <MantineProvider env="test">
      <EditorContent editor={editor} />
    </MantineProvider>,
  );
});

afterEach(() => {
  cleanup();
  editor.destroy();
  vi.unstubAllGlobals();
});

function startRename() {
  fireEvent.click(
    screen.getAllByRole("button", { name: "Rename file: first.pdf" })[0],
  );
  return screen.getByRole("textbox", { name: "Rename file" });
}

it("renames all references to the same attachment, preserving the extension and undoing them together", () => {
  const original = editor.state.doc.firstChild.firstChild;
  act(() => {
    editor.view.dispatch(editor.state.tr.insert(3, original));
  });
  const input = startRename();
  expect(input).toHaveProperty("value", "first");
  fireEvent.change(input, { target: { value: "预算 #2" } });
  fireEvent.keyDown(input, { key: "Enter" });
  const list = editor.state.doc.firstChild;
  expect(list.firstChild.attrs).toMatchObject({
    name: "预算 #2.pdf",
    url: `/api/files/${original.attrs.attachmentId}/${encodeURIComponent("预算 #2.pdf")}`,
    attachmentId: original.attrs.attachmentId,
  });
  expect(list.lastChild.attrs).toEqual(list.firstChild.attrs);
  expect(list.child(1).attrs.name).toBe("second.pdf");
  act(() => {
    editor.commands.undo();
  });
  expect(editor.state.doc.firstChild.firstChild.attrs).toEqual(original.attrs);
});

it("updates same-ID files, PDF embeds and links but leaves other IDs and custom labels alone", () => {
  const original = editor.state.doc.firstChild.firstChild;
  const { attachmentId, url, name } = original.attrs;
  const other = editor.state.doc.firstChild.lastChild;
  const link = (text: string, href: string) => ({
    type: "paragraph",
    content: [
      { type: "text", text, marks: [{ type: "link", attrs: { href } }] },
    ],
  });
  act(() => {
    editor.commands.insertContentAt(editor.state.doc.content.size, [
      link(name, url),
      link("查看原件", `${window.location.origin}${url}#page=3`),
      link(name, `https://example.org${url}`),
      { type: "pdf", attrs: { name, src: `${url}?t=1`, attachmentId } },
      { type: "attachment", attrs: { name, url } },
      { type: "attachment", attrs: { ...other.attrs, name } },
    ]);
  });
  const input = startRename();
  fireEvent.change(input, { target: { value: "新版" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  const updated = `/api/files/${attachmentId}/${encodeURIComponent("新版.pdf")}`;
  const [auto, custom, external, pdf, file, copy] = editor
    .getJSON()
    .content.slice(2);
  expect(auto.content[0]).toMatchObject({ text: "新版.pdf" });
  expect(auto.content[0].marks[0].attrs.href).toBe(updated);
  expect(custom.content[0]).toMatchObject({ text: "查看原件" });
  expect(custom.content[0].marks[0].attrs.href).toBe(
    `${window.location.origin}${updated}#page=3`,
  );
  expect(external.content[0].marks[0].attrs.href).toBe(
    `https://example.org${url}`,
  );
  expect(pdf.attrs).toMatchObject({ name: "新版.pdf", src: `${updated}?t=1` });
  expect(file.attrs).toMatchObject({ name: "新版.pdf", url: updated });
  expect(copy.attrs).toMatchObject({ name, url: other.attrs.url });
});

it("rejects invalid names and cancels edits without changing content", () => {
  const initial = editor.getJSON();
  const input = startRename();
  fireEvent.change(input, { target: { value: "../test" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByRole("alert")).toBeTruthy();
  fireEvent.keyDown(input, { key: "Escape" });
  expect(editor.getJSON()).toEqual(initial);
  expect(screen.queryByRole("textbox", { name: "Rename file" })).toBeNull();
});

it("removes only the clicked row, not the selected row, and supports undo", () => {
  act(() => {
    editor.commands.setNodeSelection(1);
  });
  const first = screen.getByRole("button", { name: "Delete row: first.pdf" });
  expect(first.closest("[data-selected]")).not.toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "Delete row: second.pdf" }),
  );
  const list = editor.state.doc.firstChild;
  expect(list.childCount).toBe(1);
  expect(list.firstChild.attrs.name).toBe("first.pdf");
  act(() => {
    editor.commands.undo();
  });
  expect(editor.state.doc.firstChild.childCount).toBe(2);
});

it("hides controls in read mode and keeps the empty list after removing the last row", () => {
  startRename();
  act(() => editor.setEditable(false));
  expect(screen.queryByRole("textbox", { name: "Rename file" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Delete row/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /Rename file/ })).toBeNull();
  act(() => editor.setEditable(true));
  fireEvent.click(
    screen.getByRole("button", { name: "Delete row: first.pdf" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Delete row: second.pdf" }),
  );
  expect(editor.state.doc.firstChild.type.name).toBe("fileList");
  expect(editor.state.doc.firstChild.childCount).toBe(0);
  expect(screen.getByText("No files")).toBeTruthy();
});
