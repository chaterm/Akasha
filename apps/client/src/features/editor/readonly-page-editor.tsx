import "@/features/editor/styles/index.css";
import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from "react";
import { Editor, EditorProvider } from "@tiptap/react";
import {
  mainExtensions,
  mainExtensionsWithoutImagePreview,
} from "@/features/editor/extensions/extensions";
import { Document } from "@tiptap/extension-document";
import { Heading, UniqueID } from "@docmost/editor-ext";
import { Text } from "@tiptap/extension-text";
import { Placeholder } from "@tiptap/extension-placeholder";
import { useSetAtom } from "jotai";
import {
  lightboxRequestAtom,
  readOnlyEditorAtom,
} from "@/features/editor/atoms/editor-atoms.ts";
import { useEditorScroll } from "./hooks/use-editor-scroll";
import { TransclusionLookupProvider } from "@/features/editor/components/transclusion/transclusion-lookup-context";
import {
  getLightboxClickRequest,
  ImagePreviewEnabledContext,
} from "@/features/editor/components/common/lightbox-view";

interface PageEditorProps {
  title: string;
  content: any;
  pageId?: string;
  shareId?: string;
}

export default function ReadonlyPageEditor({
  title,
  content,
  pageId,
  shareId,
}: PageEditorProps) {
  const imagePreviewEnabled = useContext(ImagePreviewEnabledContext);
  const setReadOnlyEditor = useSetAtom(readOnlyEditorAtom);
  const setLightboxRequest = useSetAtom(lightboxRequestAtom);
  const contentEditor = useRef<Editor | null>(null);
  const isComponentMounted = useRef(false);
  const editorCreated = useRef(false);

  const canScroll = useCallback(
    () => isComponentMounted.current && editorCreated.current,
    [isComponentMounted, editorCreated],
  );
  const initialScrollTo = window.location.hash
    ? window.location.hash.slice(1)
    : "";
  const { handleScrollTo } = useEditorScroll({ canScroll, initialScrollTo });

  useEffect(() => {
    isComponentMounted.current = true;
  }, []);

  const extensions = useMemo(() => {
    const source = imagePreviewEnabled
      ? mainExtensions
      : mainExtensionsWithoutImagePreview;
    const filteredExtensions = source.filter((ext) => ext.name !== "uniqueID");

    return [
      ...filteredExtensions,
      UniqueID.configure({
        types: ["heading", "paragraph"],
        updateDocument: false,
      }),
    ];
  }, [imagePreviewEnabled]);

  const titleExtensions = [
    Document.extend({
      content: "heading",
    }),
    Heading,
    Text,
    Placeholder.configure({
      placeholder: "Untitled",
      showOnlyWhenEditable: false,
    }),
  ];

  return (
    <TransclusionLookupProvider shareId={shareId}>
      <div className="page-title">
        <EditorProvider
          editable={false}
          immediatelyRender={true}
          extensions={titleExtensions}
          content={title}
        ></EditorProvider>
      </div>

      <EditorProvider
        editable={false}
        immediatelyRender={true}
        extensions={extensions}
        content={content}
        editorProps={
          shareId && imagePreviewEnabled
            ? {
                handleClickOn: (_view, _pos, node, nodePos) => {
                  const request = getLightboxClickRequest(
                    contentEditor.current,
                    node,
                    nodePos,
                  );
                  if (!request) return false;

                  setLightboxRequest(request);
                  return true;
                },
              }
            : {}
        }
        onCreate={({ editor }) => {
          if (editor) {
            if (pageId) {
              // @ts-ignore
              editor.storage.pageId = pageId;
            }
            setReadOnlyEditor(editor);
            contentEditor.current = editor;

            handleScrollTo(editor);
            editorCreated.current = true;
          }
        }}
      ></EditorProvider>
      <div className="readonly-page-spacer" style={{ paddingBottom: "20vh" }} />
    </TransclusionLookupProvider>
  );
}
