import { useCallback, useEffect, useRef, useState } from "react";
import { ActionIcon, Drawer } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { IconExternalLink, IconX } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import type { CitationPreview, PreviewCitationHandler } from "./chat-message";
import { useChatInfoQuery } from "../queries/ai-chat-query";
import { useChatStream } from "../hooks/use-chat-stream";
import ChatMessageList from "./chat-message-list";
import ChatEmptyState from "./chat-empty-state";
import ChatInput from "./chat-input";
import type { HomeAiPromptInitialState } from "@/features/home/components/home-ai-prompt";
import classes from "../styles/ai-chat.module.css";
import KnowledgeScopeBar from "./knowledge-scope-bar";
import { useKnowledgeScope } from "../hooks/use-knowledge-scope";
import type { ChatAttachment, PageMention } from "../types/ai-chat.types";

function CitationPreviewBody({ citation }: { citation: CitationPreview }) {
  const { t } = useTranslation();
  const url = new URL(citation.href, window.location.origin);
  const supportsEmbed =
    url.origin === window.location.origin &&
    /^\/(?:s\/[^/]+\/)?p\/[^/]+$/.test(url.pathname);
  url.searchParams.set("embed", "1");

  return (
    <div className={classes.citationDocument}>
      <a
        className={classes.citationOriginalLink}
        href={citation.href}
        target="_blank"
        rel="noopener noreferrer"
      >
        {t("Open full source in a new tab")}
        <IconExternalLink size={14} aria-hidden="true" />
      </a>
      {supportsEmbed && (
        <iframe
          data-citation-preview="true"
          className={classes.citationFrame}
          title={citation.title}
          src={url.href}
        />
      )}
    </div>
  );
}

export default function AiChatLayout() {
  const { t } = useTranslation();
  const narrow = useMediaQuery("(max-width: 70em)");
  const { chatId } = useParams<{ chatId: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const chatInfoQuery = useChatInfoQuery(chatId);
  const [isEditingHistory, setIsEditingHistory] = useState(false);
  const [citation, setCitation] = useState<CitationPreview | null>(null);
  const citationTrigger = useRef<HTMLAnchorElement | null>(null);
  const citationCloseButton = useRef<HTMLButtonElement>(null);

  const openCitation: PreviewCitationHandler = (source, trigger) => {
    citationTrigger.current = trigger;
    setCitation(source);
  };
  const closeCitation = () => setCitation(null);

  useEffect(() => {
    if (citation) {
      if (!narrow) citationCloseButton.current?.focus({ preventScroll: true });
    } else {
      citationTrigger.current?.focus({ preventScroll: true });
      citationTrigger.current = null;
    }
  }, [citation, narrow]);

  useEffect(() => {
    if (chatId && chatInfoQuery.isError) {
      navigate("/ai", { replace: true });
    }
  }, [chatId, chatInfoQuery.isError, navigate]);
  const {
    messages,
    streamingContent,
    streamingToolCalls,
    isStreaming,
    progressStage,
    thinkingSteps,
    error,
    sendMessage,
    editMessage,
    stopGeneration,
    hydrateFromServer,
  } = useChatStream(chatId);
  const knowledgeScope = useKnowledgeScope();

  const handleSend = useCallback(
    (
      content: string,
      mentions: PageMention[],
      attachments: ChatAttachment[],
    ) => {
      sendMessage(
        content,
        mentions,
        attachments,
        undefined,
        knowledgeScope.spaceIds,
      );
    },
    [knowledgeScope.spaceIds, sendMessage],
  );

  const autoSentRef = useRef(false);

  useEffect(() => {
    setIsEditingHistory(false);
    citationTrigger.current = null;
    setCitation(null);
  }, [chatId]);

  useEffect(() => {
    if (chatInfoQuery.data?.messages) {
      hydrateFromServer(chatInfoQuery.data.messages);
    }
  }, [chatInfoQuery.data, hydrateFromServer]);

  useEffect(() => {
    if (autoSentRef.current || chatId) return;
    const state = location.state as HomeAiPromptInitialState | null;
    if (!state?.initialContent && !state?.initialAttachments?.length) return;

    autoSentRef.current = true;
    handleSend(
      state.initialContent ?? "",
      state.initialMentions ?? [],
      state.initialAttachments ?? [],
    );
    navigate(location.pathname, { replace: true, state: null });
  }, [chatId, handleSend, location, navigate]);

  const hasMessages = messages.length > 0 || isStreaming || !!chatId;

  if (chatId && chatInfoQuery.isError) {
    return null;
  }

  return (
    <div className={classes.citationLayout}>
      <div className={classes.main}>
        <KnowledgeScopeBar
          options={knowledgeScope.options}
          selectedSpaceId={knowledgeScope.selectedSpaceId}
          onChange={knowledgeScope.setSelectedSpaceId}
          isLoading={knowledgeScope.isLoading}
          showManagementLinks
        />
        {hasMessages ? (
          <>
            <ChatMessageList
              messages={messages}
              isStreaming={isStreaming}
              streamingContent={streamingContent}
              streamingToolCalls={streamingToolCalls}
              progressStage={progressStage}
              thinkingSteps={thinkingSteps}
              onEditMessage={(messageId, content) => {
                citationTrigger.current = null;
                closeCitation();
                editMessage(messageId, content);
              }}
              onEditingStateChange={setIsEditingHistory}
              onPreviewCitation={openCitation}
            />
            {error && (
              <div
                style={{
                  padding:
                    "var(--mantine-spacing-sm) var(--mantine-spacing-lg)",
                  color: "var(--mantine-color-red-6)",
                  fontSize: "var(--mantine-font-size-sm)",
                }}
              >
                {error}
              </div>
            )}
            <div className={classes.inputArea}>
              <ChatInput
                isStreaming={isStreaming}
                disabled={isEditingHistory}
                onSend={handleSend}
                onStop={stopGeneration}
                chatId={chatId}
              />
            </div>
          </>
        ) : (
          <ChatEmptyState
            isStreaming={isStreaming}
            onSend={handleSend}
            onStop={stopGeneration}
          />
        )}
      </div>
      {narrow ? (
        <Drawer
          opened={Boolean(citation)}
          onClose={closeCitation}
          position="bottom"
          size="min(76dvh, 40rem)"
          title={t("Source preview")}
          classNames={{
            content: classes.citationDrawer,
            body: classes.citationPanelBody,
          }}
          closeButtonProps={{ "aria-label": t("Close") }}
          returnFocus={false}
        >
          {citation && <CitationPreviewBody citation={citation} />}
        </Drawer>
      ) : citation ? (
        <aside
          className={classes.citationPanel}
          aria-label={t("Source preview")}
          onKeyDown={(event) => {
            if (event.key === "Escape") closeCitation();
          }}
        >
          <div className={classes.citationPanelHeader}>
            <span>{t("Source preview")}</span>
            <ActionIcon
              ref={citationCloseButton}
              variant="subtle"
              color="gray"
              aria-label={t("Close")}
              onClick={closeCitation}
            >
              <IconX size={18} />
            </ActionIcon>
          </div>
          <div key={citation.href} className={classes.citationPanelBody}>
            <CitationPreviewBody citation={citation} />
          </div>
        </aside>
      ) : null}
    </div>
  );
}
