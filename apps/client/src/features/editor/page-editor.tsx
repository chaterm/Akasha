import "@/features/editor/styles/index.css";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { IndexeddbPersistence } from "y-indexeddb";
import {
  HocuspocusProvider,
  onStatusParameters,
  WebSocketStatus,
  HocuspocusProviderWebsocket,
  onSyncedParameters,
  onStatelessParameters,
} from "@hocuspocus/provider";
import {
  Editor,
  EditorContent,
  EditorProvider,
  useEditor,
  useEditorState,
} from "@tiptap/react";
import {
  collabExtensions,
  mainExtensions,
} from "@/features/editor/extensions/extensions";
import { useAtom, useSetAtom } from "jotai";
import useCollaborationUrl from "@/features/editor/hooks/use-collaboration-url";
import {
  createPageCollaborationDocument,
  getPageCollaborationSettings,
  ReadOnlyPageDocument,
  ReadOnlyPageProvider,
} from "./page-collaboration";
import { currentUserAtom } from "@/features/user/atoms/current-user-atom";
import {
  lightboxRequestAtom,
  pageCollabProviderAtom,
  pageEditorAtom,
  yjsConnectionStatusAtom,
} from "@/features/editor/atoms/editor-atoms";
import { asideStateAtom } from "@/components/layouts/global/hooks/atoms/sidebar-atom";
import {
  activeCommentIdAtom,
  commentPanelTabAtom,
  showCommentPopupAtom,
  showReadOnlyCommentPopupAtom,
} from "@/features/comment/atoms/comment-atom";
import CommentDialog from "@/features/comment/components/comment-dialog";
import { EditorBubbleMenu } from "@/features/editor/components/bubble-menu/bubble-menu";
import { ReadonlyBubbleMenu } from "@/features/editor/components/bubble-menu/readonly-bubble-menu";
import TableMenu from "@/features/editor/components/table/table-menu.tsx";
import TableCellMenu from "@/features/editor/components/table/table-cell-menu.tsx";
import { TableHandlesLayer } from "@/features/editor/components/table/handle/table-handles-layer";
import ImageMenu from "@/features/editor/components/image/image-menu.tsx";
import { ImageHoverMenu } from "@/features/editor/components/image/image-hover-menu.tsx";
import CalloutMenu from "@/features/editor/components/callout/callout-menu.tsx";
import VideoMenu from "@/features/editor/components/video/video-menu.tsx";
import PdfMenu from "@/features/editor/components/pdf/pdf-menu.tsx";
import SubpagesMenu from "@/features/editor/components/subpages/subpages-menu.tsx";
import { getLightboxClickRequest } from "@/features/editor/components/common/lightbox-view";
import {
  handleFileDrop,
  handlePaste,
} from "@/features/editor/components/common/editor-paste-handler.tsx";
import ExcalidrawMenu from "./components/excalidraw/excalidraw-menu-lazy";
import DrawioMenu from "./components/drawio/drawio-menu";
import { useCollabToken } from "@/features/auth/queries/auth-query.tsx";
import SearchAndReplaceDialog from "@/features/editor/components/search-and-replace/search-and-replace-dialog.tsx";
import { EmptyPageHint } from "@/features/editor/components/empty-page-hint/empty-page-hint";
import SearchNavigationDialog from "@/features/editor/components/search-and-replace/search-navigation-dialog.tsx";
import { useSearchNavigationParams } from "@/features/editor/components/search-and-replace/use-search-navigation-params.ts";
import { useDebouncedCallback, useDocumentVisibility } from "@mantine/hooks";
import { useIdle } from "@/hooks/use-idle.ts";
import { queryClient } from "@/main.tsx";
import { IPage } from "@/features/page/types/page.types.ts";
import { useParams, useSearchParams } from "react-router-dom";
import { extractPageSlugId, platformModifierKey } from "@/lib";
import { FIVE_MINUTES } from "@/lib/constants.ts";
import { jwtDecode } from "jwt-decode";
import { searchSpotlight } from "@/features/search/constants.ts";
import { useEditorScroll } from "./hooks/use-editor-scroll";
import { useSelectionAutoScroll } from "./hooks/use-selection-auto-scroll";
import { findScroller } from "./utils/auto-scroll";
import {
  CITATION_PARAM,
  readCitationQuote,
} from "@/features/editor/utils/citation-link";
import {
  findCitationRange,
  scrollToCitation,
} from "@/features/editor/utils/citation-locate";
import { EditorAiMenu } from "@/features/ai/components/editor/ai-menu/ai-menu";
import { EditorLinkMenu } from "@/features/editor/components/link/link-menu";
import ColumnsMenu from "@/features/editor/components/columns/columns-menu.tsx";
import { TransclusionLookupProvider } from "@/features/editor/components/transclusion/transclusion-lookup-context";
import { useTranslation } from "react-i18next";
import {
  PageEditMode,
  usePageEditMode,
} from "@/features/editor/page-edit-mode-context";

interface PageEditorProps {
  pageId: string;
  editable: boolean;
  content: any;
  canComment?: boolean;
}

function useCitationScroll(
  editor: Editor | null,
  citationParam: string | null,
) {
  useEffect(() => {
    const quote = readCitationQuote(citationParam);
    if (!editor || !quote) return;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout>;
    let stopFollowing = () => {};
    const tryScroll = () => {
      if (editor.isDestroyed) return;
      const range = findCitationRange(editor.state.doc, quote);
      if (range) {
        stopFollowing = scrollToCitation(editor.view, range);
      } else if (attempts++ < 10) {
        timer = setTimeout(tryScroll, 300);
      }
    };
    tryScroll();
    return () => {
      clearTimeout(timer);
      stopFollowing();
    };
  }, [editor, citationParam]);
}

export function PageSnapshot({
  content,
  pageId,
  citationParam = null,
}: {
  content: PageEditorProps["content"];
  pageId?: string;
  citationParam?: string | null;
}) {
  const { t } = useTranslation();
  const [editor, setEditor] = useState<Editor | null>(null);
  useCitationScroll(editor, citationParam);

  return (
    <EditorProvider
      editable={false}
      immediatelyRender={true}
      extensions={mainExtensions}
      content={content}
      editorProps={{ attributes: { "aria-label": t("Page content") } }}
      onCreate={({ editor }) => {
        if (pageId) Object.assign(editor.storage, { pageId });
        if (citationParam) setEditor(editor);
      }}
    />
  );
}

export default function PageEditor({
  pageId,
  editable,
  content,
  canComment,
}: PageEditorProps) {
  const { t } = useTranslation();
  const { pageEditMode } = usePageEditMode();
  const { url: collaborationURL, writable } = getPageCollaborationSettings(
    useCollaborationUrl(),
    pageEditMode,
    editable,
  );
  const isComponentMounted = useRef(false);
  const editorRef = useRef<Editor | null>(null);
  const bottomClickScrollRef = useRef<{
    scroller: HTMLElement;
    top: number;
    left: number;
  } | null>(null);

  useEffect(() => {
    isComponentMounted.current = true;
  }, []);

  const [currentUser] = useAtom(currentUserAtom);
  const [, setEditor] = useAtom(pageEditorAtom);
  const setCollabProvider = useSetAtom(pageCollabProviderAtom);
  const [, setAsideState] = useAtom(asideStateAtom);
  const [, setActiveCommentId] = useAtom(activeCommentIdAtom);
  const setCommentPanelTab = useSetAtom(commentPanelTabAtom);
  const [showCommentPopup, setShowCommentPopup] = useAtom(showCommentPopupAtom);
  const [showReadOnlyCommentPopup] = useAtom(showReadOnlyCommentPopupAtom);
  const setLightboxRequest = useSetAtom(lightboxRequestAtom);
  const [isLocalSynced, setIsLocalSynced] = useState(false);
  const [isRemoteSynced, setIsRemoteSynced] = useState(false);
  const [yjsConnectionStatus, setYjsConnectionStatus] = useAtom(
    yjsConnectionStatusAtom,
  );
  const menuContainerRef = useRef(null);
  const { data: collabQuery, refetch: refetchCollabToken } = useCollabToken();
  const { isIdle, resetIdle } = useIdle(FIVE_MINUTES, { initialState: false });
  const documentState = useDocumentVisibility();
  const { pageSlug } = useParams();
  const [searchParams] = useSearchParams();
  const [citationParam] = useState(() => searchParams.get(CITATION_PARAM));
  const slugId = extractPageSlugId(pageSlug);
  const canScroll = useCallback(
    () => Boolean(isComponentMounted.current && editorRef.current),
    [isComponentMounted],
  );
  const { handleScrollTo } = useEditorScroll({ canScroll });
  const providersRef = useRef<{
    local: IndexeddbPersistence | null;
    remote: HocuspocusProvider;
    socket: HocuspocusProviderWebsocket;
  } | null>(null);
  const [providersReady, setProvidersReady] = useState(false);

  useEffect(() => {
    if (!providersRef.current) {
      const documentName = `page.${pageId}`;
      const { document: ydoc, local } = createPageCollaborationDocument(
        documentName,
        writable,
      );
      const socket = new HocuspocusProviderWebsocket({
        url: collaborationURL,
      });
      const onLocalSyncedHandler = () => {
        setIsLocalSynced(true);
      };
      const onStatusHandler = (event: onStatusParameters) => {
        setYjsConnectionStatus(event.status);
      };
      const onSyncedHandler = (event: onSyncedParameters) => {
        setIsRemoteSynced(event.state);
      };
      const onStatelessHandler = ({ payload }: onStatelessParameters) => {
        try {
          const message = JSON.parse(payload);
          if (message?.type !== "page.updated" || !message.updatedAt) return;
          void queryClient.invalidateQueries({
            queryKey: ["page-attachments", pageId],
          });
          const pageData = queryClient.getQueryData<IPage>(["pages", slugId]);
          if (pageData) {
            queryClient.setQueryData(["pages", slugId], {
              ...pageData,
              updatedAt: message.updatedAt,
              ...(message.lastUpdatedBy && {
                lastUpdatedBy: message.lastUpdatedBy,
              }),
            });
          }
        } catch {
          // ignore unrelated stateless messages
        }
      };
      const onAuthenticationFailedHandler = () => {
        const payload = jwtDecode(collabQuery?.token);
        const now = Date.now().valueOf() / 1000;
        const isTokenExpired = now >= payload.exp;
        if (isTokenExpired) {
          refetchCollabToken().then((result) => {
            if (result.data?.token && providersRef.current?.remote === remote) {
              socket.disconnect();
              setTimeout(() => {
                if (providersRef.current?.remote !== remote) return;
                remote.configuration.token = result.data.token;
                socket.connect();
              }, 100);
            }
          });
        }
      };
      const Provider = writable ? HocuspocusProvider : ReadOnlyPageProvider;
      const remote = new Provider({
        websocketProvider: socket,
        name: documentName,
        document: ydoc,
        token: collabQuery?.token,
        onAuthenticationFailed: onAuthenticationFailedHandler,
        onStatus: onStatusHandler,
        onSynced: onSyncedHandler,
        onStateless: onStatelessHandler,
      });

      local?.on("synced", onLocalSyncedHandler);
      providersRef.current = { socket, local, remote };
      remote.attach();
      setCollabProvider(remote);
      setProvidersReady(true);
    } else {
      setProvidersReady(true);
    }
    return () => {
      // @ts-ignore
      setEditor((current) => (current === editorRef.current ? null : current));
      setCollabProvider(null);
      providersRef.current?.socket.destroy();
      providersRef.current?.remote.destroy();
      providersRef.current?.local?.destroy();
      providersRef.current = null;
    };
  }, [pageId, collaborationURL, writable, setEditor, setCollabProvider]);

  useEffect(() => {
    if (!providersReady || !providersRef.current) return;
    const socket = providersRef.current.socket;

    if (
      isIdle &&
      documentState === "hidden" &&
      yjsConnectionStatus === WebSocketStatus.Connected
    ) {
      socket.disconnect();
      return;
    }
    if (
      documentState === "visible" &&
      yjsConnectionStatus === WebSocketStatus.Disconnected
    ) {
      resetIdle();
      socket.connect();
    }
  }, [isIdle, documentState, providersReady, resetIdle]);

  const extensions = useMemo(() => {
    const base = writable
      ? mainExtensions
      : [...mainExtensions, ReadOnlyPageDocument];
    if (!providersReady || !providersRef.current || !currentUser?.user) {
      return base;
    }

    return [
      ...base,
      ...collabExtensions(providersRef.current.remote, currentUser.user),
    ];
  }, [providersReady, currentUser?.user, writable]);

  const editor = useEditor(
    {
      extensions,
      editable: writable,
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
      editorProps: {
        scrollThreshold: 80,
        scrollMargin: 80,
        attributes: {
          "aria-label": t("Page content"),
        },
        handleDOMEvents: {
          keydown: (_view, event) => {
            if (platformModifierKey(event) && event.code === "KeyK") {
              searchSpotlight.open();
              return true;
            }
            if (["ArrowUp", "ArrowDown", "Enter"].includes(event.key)) {
              const slashCommand = document.querySelector("#slash-command");
              if (slashCommand) {
                return true;
              }
            }
            if (
              [
                "ArrowUp",
                "ArrowDown",
                "ArrowLeft",
                "ArrowRight",
                "Enter",
              ].includes(event.key)
            ) {
              const emojiCommand = document.querySelector("#emoji-command");
              if (emojiCommand) {
                return true;
              }
            }
          },
        },
        handlePaste: (_view, event) => {
          if (!editorRef.current) return false;

          return handlePaste(
            editorRef.current,
            event,
            pageId,
            currentUser?.user.id,
          );
        },
        handleDrop: (_view, event, _slice, moved) => {
          if (!editorRef.current) return false;

          return handleFileDrop(editorRef.current, event, moved, pageId);
        },
        handleClickOn: (view, _pos, node, nodePos) => {
          if (view.editable) return false;

          const request = getLightboxClickRequest(
            editorRef.current,
            node,
            nodePos,
          );
          if (!request) return false;

          setLightboxRequest(request);
          return true;
        },
        handleDoubleClickOn: (_view, _pos, node, nodePos) => {
          const request = getLightboxClickRequest(
            editorRef.current,
            node,
            nodePos,
          );
          if (!request) return false;

          setLightboxRequest(request);
          return true;
        },
      },
      onCreate({ editor }) {
        if (editor) {
          // @ts-ignore
          setEditor(editor);
          // @ts-ignore
          editor.storage.pageId = pageId;
          handleScrollTo(editor);
          editorRef.current = editor;
        }
      },
      onUpdate({ editor }) {
        if (editor.isEmpty) return;
        // PM documents are immutable. Serialize only the last snapshot in a burst.
        debouncedUpdateContent(editor.state.doc);
      },
    },
    [pageId, editable, extensions],
  );

  useEffect(() => {
    if (!editor) return;
    editorRef.current = editor;
    // @ts-ignore
    setEditor(editor);
    return () => {
      // @ts-ignore
      setEditor((current) => (current === editor ? null : current));
    };
  }, [editor, setEditor]);

  useSelectionAutoScroll(editor);

  const editorIsEditable = useEditorState({
    editor,
    selector: (ctx) => {
      return ctx.editor?.isEditable ?? false;
    },
  });
  const editorIsEmpty = useEditorState({
    editor,
    selector: (ctx) => ctx.editor?.isEmpty ?? false,
  });
  const showEmptyPageHint =
    editable && pageEditMode === PageEditMode.Edit && editorIsEmpty;

  const debouncedUpdateContent = useDebouncedCallback(
    (doc: Editor["state"]["doc"]) => {
      const pageData = queryClient.getQueryData<IPage>(["pages", slugId]);

      if (pageData) {
        queryClient.setQueryData(["pages", slugId], {
          ...pageData,
          content: doc.toJSON(),
        });
      }
    },
    3000,
  );

  const handleActiveCommentEvent = (event) => {
    const { commentId, resolved } = event.detail;

    if (resolved) {
      return;
    }

    setActiveCommentId(commentId);
    setCommentPanelTab("open");
    setAsideState({ tab: "comments", isAsideOpen: true });

    setTimeout(() => {
      const selector = `div[data-comment-id="${commentId}"]`;
      const commentElement = document.querySelector(selector);
      commentElement?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 400);
  };

  useEffect(() => {
    document.addEventListener("ACTIVE_COMMENT_EVENT", handleActiveCommentEvent);
    return () => {
      document.removeEventListener(
        "ACTIVE_COMMENT_EVENT",
        handleActiveCommentEvent,
      );
    };
  }, []);

  useEffect(() => {
    setActiveCommentId(null);
    setShowCommentPopup(false);
  }, [pageId]);

  const isSynced = (!writable || isLocalSynced) && isRemoteSynced;

  useEffect(() => {
    const timeout = setTimeout(() => {
      if (yjsConnectionStatus === WebSocketStatus.Connecting || !isSynced) {
        setYjsConnectionStatus(WebSocketStatus.Disconnected);
      }
    }, 7500);

    return () => clearTimeout(timeout);
  }, [yjsConnectionStatus, isSynced]);
  useEffect(() => {
    if (!editor) return;
    editor.setEditable(writable);
  }, [editor, writable]);

  const hasConnectedOnceRef = useRef(false);
  const [showStatic, setShowStatic] = useState(true);

  useSearchNavigationParams({
    editor,
    isSynced,
    pageId,
    searchParams,
    showStatic,
  });

  useEffect(() => {
    if (
      !hasConnectedOnceRef.current &&
      yjsConnectionStatus === WebSocketStatus.Connected &&
      isSynced
    ) {
      hasConnectedOnceRef.current = true;
      setShowStatic(false);
    }
  }, [yjsConnectionStatus, isSynced]);

  useCitationScroll(showStatic ? null : editor, citationParam);

  return (
    <TransclusionLookupProvider>
      {showStatic ? (
        <PageSnapshot content={content} />
      ) : (
        <div className="editor-container" style={{ position: "relative" }}>
          <div ref={menuContainerRef}>
            <EditorContent editor={editor} />
            {showEmptyPageHint && <EmptyPageHint />}

            {editor && (
              <SearchAndReplaceDialog editor={editor} editable={writable} />
            )}
            {editor && <SearchNavigationDialog editor={editor} />}

            {editor && editable && (
              <EditorAiMenu editor={editor} readOnly={!editorIsEditable} />
            )}

            {editor && editorIsEditable && (
              <div>
                <EditorLinkMenu editor={editor} />
                <EditorBubbleMenu editor={editor} />
                <TableMenu editor={editor} />
                <TableCellMenu editor={editor} />
                <TableHandlesLayer editor={editor} />
                <ImageMenu editor={editor} />
                <ImageHoverMenu editor={editor} />
                <VideoMenu editor={editor} />
                <PdfMenu editor={editor} />
                <CalloutMenu editor={editor} />
                <SubpagesMenu editor={editor} />
                <ExcalidrawMenu editor={editor} />
                <DrawioMenu editor={editor} />
                <ColumnsMenu editor={editor} />
              </div>
            )}
            {editor &&
              !editorIsEditable &&
              (editable || canComment) &&
              providersRef.current && (
                <ReadonlyBubbleMenu editor={editor} canAskAi={editable} />
              )}
            {showCommentPopup && (
              <CommentDialog editor={editor} pageId={pageId} />
            )}
            {showReadOnlyCommentPopup && (
              <CommentDialog editor={editor} pageId={pageId} readOnly />
            )}
          </div>
          <div
            onMouseDown={(event) => {
              if (event.button !== 0) return;
              const scroller = findScroller(event.currentTarget);
              bottomClickScrollRef.current = {
                scroller,
                top: scroller.scrollTop,
                left: scroller.scrollLeft,
              };
              event.preventDefault();
            }}
            onClick={() => {
              if (!editor.isEditable) return;
              const saved = bottomClickScrollRef.current;
              const scroller =
                saved?.scroller ??
                (document.scrollingElement as HTMLElement | null) ??
                document.documentElement;
              const top = saved?.top ?? scroller.scrollTop;
              const left = saved?.left ?? scroller.scrollLeft;
              // Focusing at the end can make the browser scroll the caret
              // into view, so keep the viewport where the user clicked.
              editor.commands.focus("end", { scrollIntoView: false });
              const restore = () => {
                if (scroller.scrollTop !== top) scroller.scrollTop = top;
                if (scroller.scrollLeft !== left) scroller.scrollLeft = left;
              };
              restore();
              requestAnimationFrame(() => {
                restore();
                requestAnimationFrame(restore);
              });
            }}
            style={{ paddingBottom: "20vh" }}
          ></div>
        </div>
      )}
    </TransclusionLookupProvider>
  );
}
