import {
  HocuspocusProvider,
  HocuspocusProviderWebsocket,
} from "@hocuspocus/provider";
import { Editor } from "@tiptap/core";
import { Collaboration } from "@tiptap/extension-collaboration";
import StarterKit from "@tiptap/starter-kit";
import { TrailingNode } from "@docmost/editor-ext";
import { IndexeddbPersistence } from "y-indexeddb";
import * as Y from "yjs";
import { afterEach, expect, it, vi } from "vitest";
import {
  createPageCollaborationDocument,
  getPageCollaborationSettings,
  ReadOnlyPageDocument,
  ReadOnlyPageProvider,
} from "./page-collaboration";
import { PageEditMode } from "./page-edit-mode-context";

vi.mock("y-indexeddb", () => ({
  IndexeddbPersistence: vi.fn(function Persistence() {}),
}));

afterEach(() => vi.clearAllMocks());

it.each([
  [PageEditMode.Read, true, false],
  [PageEditMode.Read, false, false],
  [PageEditMode.Edit, true, true],
  [PageEditMode.Edit, false, false],
])(
  "configures %s with edit permission %s as writable=%s",
  (mode, canEdit, writable) => {
    const settings = getPageCollaborationSettings(
      "wss://example.test/collab?other=1&readOnly=true",
      mode,
      canEdit,
    );
    const params = new URL(settings.url).searchParams;
    expect(settings.writable).toBe(writable);
    expect(params.get("readOnly")).toBe(writable ? null : "true");
    expect(params.get("other")).toBe("1");
  },
);

it("only restores and persists IndexedDB state for the editor", () => {
  const reader = createPageCollaborationDocument("page.1", false);
  const writer = createPageCollaborationDocument("page.1", true);
  try {
    expect(reader.local).toBeNull();
    expect(reader.document).not.toBe(writer.document);
    expect(IndexeddbPersistence).toHaveBeenCalledExactlyOnceWith(
      "page.1",
      writer.document,
    );
  } finally {
    reader.document.destroy();
    writer.document.destroy();
  }
});

it("updates the reader from Yjs without writing auto-inserted paragraphs or local changes back", () => {
  const source = new Y.Doc();
  const client = new Y.Doc();
  const editor = new Editor({
    editable: false,
    extensions: [
      StarterKit.configure({ undoRedo: false }),
      TrailingNode,
      ReadOnlyPageDocument,
      Collaboration.configure({ document: client }),
    ],
  });
  const remoteOrigin = {};
  const localUpdate = vi.fn();
  client.on("update", (_, origin) => {
    if (origin !== remoteOrigin) localUpdate();
  });

  try {
    const heading = new Y.XmlElement("heading");
    const text = new Y.XmlText();
    text.insert(0, "remote text");
    heading.insert(0, [text]);
    source.getXmlFragment("default").insert(0, [heading]);
    Y.applyUpdate(client, Y.encodeStateAsUpdate(source), remoteOrigin);

    expect(editor.getText()).toBe("remote text");
    expect(editor.getJSON().content?.map((node) => node.type)).toEqual([
      "heading",
    ]);
    editor.commands.setTextSelection(2);
    expect(editor.state.selection.from).toBe(2);
    editor.commands.insertContent("local text");
    expect(editor.getText()).toBe("remote text");
    expect(localUpdate).not.toHaveBeenCalled();
  } finally {
    editor.destroy();
    source.destroy();
    client.destroy();
  }
});

it.each([
  [ReadOnlyPageProvider, false],
  [HocuspocusProvider, true],
])("%s sends local Yjs changes only if writable=%s", (Provider, writable) => {
  const document = new Y.Doc();
  const socket = new HocuspocusProviderWebsocket({
    url: "wss://example.test/collab",
    autoConnect: false,
  });
  const provider = new Provider({
    document,
    name: "page.1",
    websocketProvider: socket,
  });
  const send = vi.spyOn(provider, "send");

  try {
    document.getText("body").insert(0, "local update");
    expect(send).toHaveBeenCalledTimes(writable ? 1 : 0);
    expect(provider.hasUnsyncedChanges).toBe(writable);
  } finally {
    provider.destroy();
    socket.destroy();
    document.destroy();
  }
});
