import { HocuspocusProvider } from "@hocuspocus/provider";
import { Extension } from "@tiptap/core";
import { isChangeOrigin } from "@tiptap/extension-collaboration";
import { Plugin } from "@tiptap/pm/state";
import { IndexeddbPersistence } from "y-indexeddb";
import * as Y from "yjs";
import { PageEditMode } from "./page-edit-mode-context";

export function getPageCollaborationSettings(
  baseUrl: string,
  mode: PageEditMode,
  canEdit: boolean,
) {
  const writable = canEdit && mode === PageEditMode.Edit;
  const url = new URL(baseUrl);
  if (writable) {
    url.searchParams.delete("readOnly");
  } else {
    url.searchParams.set("readOnly", "true");
  }
  return { url: url.toString(), writable };
}

export function createPageCollaborationDocument(
  documentName: string,
  writable: boolean,
) {
  const document = new Y.Doc();
  // A reader must not load pending editor updates or persist its local state
  // to the editor's cache. Editing keeps the existing offline drafts.
  const local = writable
    ? new IndexeddbPersistence(documentName, document)
    : null;
  return { document, local };
}

export class ReadOnlyPageProvider extends HocuspocusProvider {
  override documentUpdateHandler() {
    // Do not send a local Y.Doc update on a reader's socket. The normal
    // handshake and inbound updates still run on the read-only connection.
  }
}

export const ReadOnlyPageDocument = Extension.create({
  name: "readOnlyPageDocument",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        // Keep remote updates and selection changes. Reject local body edits,
        // including automatically appended transactions such as TrailingNode.
        filterTransaction: (tr) => !tr.docChanged || isChangeOrigin(tr),
      }),
    ];
  },
});
