import { useOutletContext, useParams, useSearchParams } from "react-router-dom";
import { PageSnapshot } from "@/features/editor/page-editor";
import { TransclusionLookupProvider } from "@/features/editor/components/transclusion/transclusion-lookup-context";
import { CITATION_PARAM } from "@/features/editor/utils/citation-link";
import editorClasses from "@/features/editor/styles/editor.module.css";
import { usePageQuery } from "@/features/page/queries/page-query";
import { FullEditor } from "@/features/editor/full-editor";
import HistoryModal from "@/features/page-history/components/history-modal";
import { Helmet } from "react-helmet-async";
import PageHeader from "@/features/page/components/header/page-header.tsx";
import { extractPageSlugId } from "@/lib";
import { useGetSpaceBySlugQuery } from "@/features/space/queries/space-query.ts";
import { useCommentDeepLink } from "@/features/comment/hooks/use-comment-deep-link";
import { useTranslation } from "react-i18next";
import React, { useEffect } from "react";
import { useSetAtom } from "jotai";
import { asideStateAtom } from "@/components/layouts/global/hooks/atoms/sidebar-atom";
import { EmptyState } from "@/components/ui/empty-state.tsx";
import { IconAlertTriangle, IconFileOff } from "@tabler/icons-react";
import { Button, Center, Loader } from "@mantine/core";
import { Link } from "react-router-dom";
import { ErrorBoundary } from "react-error-boundary";
import {
  PageEditMode,
  PageEditModeProvider,
} from "@/features/editor/page-edit-mode-context";
import { useOpenInEditModeOnce } from "@/features/editor/use-open-in-edit-mode";
import { recordPageVisit } from "@/features/page-visit/services/page-visit-service";
import { queryClient } from "@/main";
import { RECENT_PAGE_VISITS_QUERY_KEY } from "@/features/page-visit/queries/page-visit-query";
import { useHistorySnapshot } from "@/features/page-history/hooks";
const MemoizedFullEditor = React.memo(FullEditor);
const MemoizedPageHeader = React.memo(PageHeader);
const MemoizedHistoryModal = React.memo(HistoryModal);

export default function Page() {
  const { t } = useTranslation();
  const { pageSlug } = useParams();

  return (
    <ErrorBoundary
      resetKeys={[pageSlug]}
      fallbackRender={({ resetErrorBoundary }) => (
        <EmptyState
          icon={IconAlertTriangle}
          title={t("Failed to load page. An error occurred.")}
          action={
            <Button
              variant="default"
              size="sm"
              mt="xs"
              onClick={resetErrorBoundary}
            >
              {t("Try again")}
            </Button>
          }
        />
      )}
    >
      <PageContent pageSlug={pageSlug} />
    </ErrorBoundary>
  );
}

function PageContent({ pageSlug }: { pageSlug: string | undefined }) {
  const { t } = useTranslation();
  const embedded = useOutletContext<boolean | null>() === true;
  const [search] = useSearchParams();

  const {
    data: page,
    isLoading,
    isError,
    error,
  } = usePageQuery({ pageId: extractPageSlugId(pageSlug) });
  const { data: space } = useGetSpaceBySlugQuery(
    embedded ? undefined : page?.space?.slug,
  );
  const setAsideState = useSetAtom(asideStateAtom);

  useEffect(() => {
    if (!embedded) setAsideState({ tab: "", isAsideOpen: false });
  }, [page?.id, setAsideState, embedded]);

  useCommentDeepLink(embedded ? undefined : page?.id);

  useEffect(() => {
    if (embedded || !page?.id || isLoading || isError) return;

    void recordPageVisit(page.id)
      .then(() =>
        queryClient.invalidateQueries({
          queryKey: [RECENT_PAGE_VISITS_QUERY_KEY],
        }),
      )
      .catch(() => undefined);
  }, [page?.id, isLoading, isError, embedded]);

  const canEdit = !page?.deletedAt && (page?.permissions?.canEdit ?? false);
  const openInEditMode = useOpenInEditModeOnce(page?.id);
  const saveHistorySnapshot = useHistorySnapshot(page?.id);
  const canComment =
    !page?.deletedAt &&
    (canEdit || space?.settings?.comments?.allowViewerComments === true);

  if (isLoading) {
    return embedded ? (
      <Center p="xl">
        <Loader size="sm" />
      </Center>
    ) : null;
  }

  if (isError || !page) {
    if ([401, 403, 404].includes(error?.["status"])) {
      return (
        <EmptyState
          icon={IconFileOff}
          title={t("Page not found")}
          description={t(
            "This page may have been deleted, moved, or you may not have access.",
          )}
          action={
            <Button
              component={Link}
              to="/home"
              variant="default"
              size="sm"
              mt="xs"
            >
              {t("Go to homepage")}
            </Button>
          }
        />
      );
    }
    return (
      <EmptyState icon={IconFileOff} title={t("Error fetching page data.")} />
    );
  }

  if (embedded) {
    return (
      <main className={editorClasses.editor}>
        <div className="page-title">
          <div className="ProseMirror">
            <h1>{page.title || t("Untitled")}</h1>
          </div>
        </div>
        <TransclusionLookupProvider>
          <PageSnapshot
            key={page.id}
            pageId={page.id}
            content={page.content}
            citationParam={search.get(CITATION_PARAM)}
          />
        </TransclusionLookupProvider>
      </main>
    );
  }

  if (!space) {
    return <></>;
  }

  return (
    page && (
      <div>
        <Helmet>
          <title>{`${page?.icon || ""}  ${page?.title || t("untitled")}`}</title>
        </Helmet>

        <PageEditModeProvider
          key={page.id}
          initialMode={
            canEdit && openInEditMode ? PageEditMode.Edit : PageEditMode.Read
          }
          onSave={saveHistorySnapshot}
        >
          <MemoizedPageHeader readOnly={!canEdit} />

          <MemoizedFullEditor
            pageId={page.id}
            title={page.title}
            content={page.content}
            slugId={page.slugId}
            spaceSlug={page?.space?.slug}
            editable={canEdit}
            creator={page.creator}
            contributors={page.contributors}
            canComment={canComment}
          />
        </PageEditModeProvider>
        <MemoizedHistoryModal pageId={page.id} />
      </div>
    )
  );
}
