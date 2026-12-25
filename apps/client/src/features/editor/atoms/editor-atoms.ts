import { atom } from "jotai";
import { Editor } from "@tiptap/core";
import { HocuspocusProvider } from "@hocuspocus/provider";

export const pageEditorAtom = atom<Editor | null>(null);

export const pageCollabProviderAtom = atom<HocuspocusProvider | null>(
  null as HocuspocusProvider | null,
);

export const titleEditorAtom = atom<Editor | null>(null);

export const readOnlyEditorAtom = atom(null as Editor | null);

export const yjsConnectionStatusAtom = atom<string>("");

export const showAiMenuAtom = atom(false);

export const showLinkMenuAtom = atom(false);

export type LightboxRequest = {
  editor: Editor;
  src: string;
  type: "image" | "video";
  alt?: string;
  pos?: number;
};

export const lightboxRequestAtom = atom(null as LightboxRequest | null);
