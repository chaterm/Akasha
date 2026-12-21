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
import { useInitialPageAside } from "@/features/page/hooks/use-initial-page-aside";
import { EmptyState } from "@/components/ui/empty-state.tsx";
import { IconAlertTriangle, IconFileOff } from "@tabler/icons-react";
import { Button, Center, Loader } from "@mantine/core";
import { Link } from "react-router-dom";
import { ErrorBoundary, type FallbackProps } from "react-error-boundary";
import {
  PageEditMode,
  PageEditModeProvider,
  usePageEditMode,
} from "@/features/editor/page-edit-mode-context";
import { useOpenInEditModeOnce } from "@/features/editor/use-open-in-edit-mode";
import { recordPageVisit } from "@/features/page-visit/services/page-visit-service";
import { queryClient } from "@/main";
import { RECENT_PAGE_VISITS_QUERY_KEY } from "@/features/page-visit/queries/page-visit-query";
import { useHistorySnapshot } from "@/features/page-history/hooks";
import { reloadForUpdatedAssets } from "@/lib/preload-recovery";
const MemoizedFullEditor = React.memo(FullEditor);
const MemoizedPageHeader = React.memo(PageHeader);
const MemoizedHistoryModal = React.memo(HistoryModal);

export default function Page() {
  const { pageSlug } = useParams();

  return (
    <ErrorBoundary resetKeys={[pageSlug]} FallbackComponent={PageLoadError}>
      <PageContent pageSlug={pageSlug} />
    </ErrorBoundary>
  );
}

function PageLoadError({
  error,
  resetErrorBoundary,
  autoReload = false,
}: FallbackProps & { autoReload?: boolean }) {
  const { t } = useTranslation();

  useEffect(() => {
    if (!autoReload) return;
    const controller = new AbortController();
    void reloadForUpdatedAssets(error, controller.signal);
    return () => controller.abort();
  }, [autoReload, error]);

  return (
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
  );
}

function PageEditorBoundary({
  children,
  pageSlug,
}: React.PropsWithChildren<{ pageSlug: string | undefined }>) {
  const { pageEditMode } = usePageEditMode();

  return (
    <ErrorBoundary
      resetKeys={[pageSlug]}
      fallbackRender={(props) => (
        <PageLoadError
          {...props}
          autoReload={pageEditMode === PageEditMode.Read}
        />
      )}
    >
      {children}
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
  useInitialPageAside(isError || page?.deletedAt ? undefined : page?.id, embedded);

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
          <PageEditorBoundary pageSlug={pageSlug}>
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
          </PageEditorBoundary>
          <MemoizedHistoryModal pageId={page.id} />
        </PageEditModeProvider>
      </div>
    )
  );
}
