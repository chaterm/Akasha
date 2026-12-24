import {
  usePageHistoryListQuery,
  prefetchPageHistory,
} from "@/features/page-history/queries/page-history-query";
import HistoryItem from "@/features/page-history/components/history-item";
import { VersionCard, VersionRole } from "@/features/page-history/components/version-card";
import {
  browseHistoryIdAtom,
  compareBaseIdAtom,
  compareTargetIdAtom,
  currentVersionId,
  historyModeAtom,
  HistoryMode,
} from "@/features/page-history/atoms/history-atoms";
import {
  assignBaseRole,
  assignTargetRole,
  canAssignBase,
  canAssignTarget,
  toggleCompareSelection,
} from "@/features/page-history/utils/compare-roles";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { ScrollArea, Group, Loader, Center, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { useHistoryRestore } from "@/features/page-history/hooks";
import { formattedDate } from "@/lib/time";
import type { CurrentPageVersion } from "@/features/page-history/hooks/use-current-page-version";
import classes from "./css/history.module.css";

const PREFETCH_DELAY_MS = 150;

interface Props {
  pageId: string;
  currentVersion: CurrentPageVersion;
}

function HistoryList({ pageId, currentVersion }: Props) {
  const { t } = useTranslation();
  const [mode, setMode] = useAtom(historyModeAtom);
  const [browseHistoryId, setBrowseHistoryId] = useAtom(browseHistoryIdAtom);
  const baseId = useAtomValue(compareBaseIdAtom);
  const setBaseId = useSetAtom(compareBaseIdAtom);
  const targetId = useAtomValue(compareTargetIdAtom);
  const setTargetId = useSetAtom(compareTargetIdAtom);

  const {
    data: pageHistoryData,
    isLoading,
    isError,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = usePageHistoryListQuery(pageId);

  const historyItems = useMemo(
    () => pageHistoryData?.pages.flatMap((page) => page.items) ?? [],
    [pageHistoryData],
  );
  const totalHistoryCount =
    pageHistoryData?.pages[0]?.meta.total ?? historyItems.length;

  const orderedIds = useMemo(
    () => [currentVersionId, ...historyItems.map((item) => item.id)],
    [historyItems],
  );

  const loadMoreRef = useRef<HTMLDivElement>(null);
  const prefetchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { canRestore, confirmRestore } = useHistoryRestore();

  const clearPrefetchTimeout = useCallback(() => {
    if (prefetchTimeoutRef.current) {
      clearTimeout(prefetchTimeoutRef.current);
      prefetchTimeoutRef.current = null;
    }
  }, []);

  const prefetchOnHover = useCallback(
    (historyId: string) => {
      clearPrefetchTimeout();
      prefetchTimeoutRef.current = setTimeout(() => {
        prefetchPageHistory(historyId);
      }, PREFETCH_DELAY_MS);
    },
    [clearPrefetchTimeout],
  );

  useEffect(() => {
    return clearPrefetchTimeout;
  }, [clearPrefetchTimeout]);

  useEffect(() => {
    if (!browseHistoryId) {
      setBrowseHistoryId(currentVersionId);
    }
  }, [browseHistoryId, setBrowseHistoryId]);

  useEffect(() => {
    const sentinel = loadMoreRef.current;
    if (!sentinel || !hasNextPage) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !isFetchingNextPage) {
          fetchNextPage();
        }
      },
      { threshold: 0.1 },
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);

  const handleModeChange = useCallback(
    (nextMode: HistoryMode) => {
      setMode(nextMode);
      if (nextMode === "browse" && !browseHistoryId) {
        setBrowseHistoryId(currentVersionId);
      }
      if (nextMode === "compare" && !baseId && !targetId) {
        setBaseId(historyItems[0]?.id ?? "");
        setTargetId(currentVersionId);
      }
    },
    [
      setMode,
      setBrowseHistoryId,
      setBaseId,
      setTargetId,
      browseHistoryId,
      baseId,
      targetId,
      historyItems,
    ],
  );

  const handleSelect = useCallback(
    (id: string) => {
      if (mode === "browse") {
        setBrowseHistoryId(id);
        return;
      }
      const next = toggleCompareSelection(
        { baseId, targetId },
        id,
        orderedIds,
      );
      if (!next) return;
      setBaseId(next.baseId);
      setTargetId(next.targetId);
    },
    [mode, baseId, targetId, orderedIds, setBrowseHistoryId, setBaseId, setTargetId],
  );

  const handleSetBase = useCallback(
    (id: string) => {
      const next = assignBaseRole({ baseId, targetId }, id, orderedIds);
      if (!next) return;
      setBaseId(next.baseId);
      setTargetId(next.targetId);
    },
    [baseId, targetId, orderedIds, setBaseId, setTargetId],
  );

  const handleSetTarget = useCallback(
    (id: string) => {
      const next = assignTargetRole({ baseId, targetId }, id, orderedIds);
      if (!next) return;
      setBaseId(next.baseId);
      setTargetId(next.targetId);
    },
    [baseId, targetId, orderedIds, setBaseId, setTargetId],
  );

  const selection = useMemo(() => ({ baseId, targetId }), [baseId, targetId]);

  const roleFor = useCallback(
    (id: string): VersionRole => {
      if (mode !== "compare") return null;
      if (baseId === id) return "base";
      if (targetId === id) return "target";
      return null;
    },
    [mode, baseId, targetId],
  );

  const isSelectedFor = useCallback(
    (id: string) => {
      if (mode === "browse") return browseHistoryId === id;
      return baseId === id || targetId === id;
    },
    [mode, browseHistoryId, baseId, targetId],
  );

  const handleRestore = useCallback(
    (id: string) => confirmRestore(id),
    [confirmRestore],
  );

  return (
    <div className={classes.sidebarInner}>
      <div className={classes.sidebarHead}>
        <div className={classes.sidebarHeadRow}>
          <span className={classes.sidebarTitle}>{t("Version timeline")}</span>
        </div>
        <div className={classes.modeSwitch} role="tablist">
          <button
            type="button"
            className={mode === "browse" ? classes.modeButtonActive : classes.modeButton}
            onClick={() => handleModeChange("browse")}
          >
            {t("Browse versions")}
          </button>
          <button
            type="button"
            className={mode === "compare" ? classes.modeButtonActive : classes.modeButton}
            onClick={() => handleModeChange("compare")}
          >
            {t("Compare versions")}
          </button>
        </div>
      </div>

      <ScrollArea
        className={classes.timelineScroll}
        type="scroll"
        scrollbarSize={5}
      >
        <div className={classes.timeline}>
          <div className={classes.sectionLabel}>{t("Current version")}</div>
          <VersionCard
            id={currentVersionId}
            tag={t("Current")}
            name={t("Current page content")}
            authorName={currentVersion.author?.name}
            authorAvatarUrl={currentVersion.author?.avatarUrl}
            timeLabel={
              currentVersion.updatedAt
                ? formattedDate(new Date(currentVersion.updatedAt))
                : ""
            }
            isCurrent
            mode={mode}
            isSelected={isSelectedFor(currentVersionId)}
            role={roleFor(currentVersionId)}
            onSelect={handleSelect}
            onSetBase={handleSetBase}
            onSetTarget={handleSetTarget}
            canSetBase={
              roleFor(currentVersionId) === "base" ||
              canAssignBase(selection, currentVersionId, orderedIds)
            }
            canSetTarget={
              roleFor(currentVersionId) === "target" ||
              canAssignTarget(selection, currentVersionId, orderedIds)
            }
          />

          <div className={classes.sectionLabel}>{t("Historical versions")}</div>

          {isLoading ? (
            <Center py="sm">
              <Loader size="sm" />
            </Center>
          ) : isError ? (
            <Text size="sm" c="dimmed" p="xs">
              {t("Error loading page history.")}
            </Text>
          ) : historyItems.length === 0 ? (
            <Text size="sm" c="dimmed" p="xs">
              {t("No page history saved yet.")}
            </Text>
          ) : (
            historyItems.map((historyItem, index) => (
              <div
                key={historyItem.id}
                onMouseEnter={() => prefetchOnHover(historyItem.id)}
                onMouseLeave={clearPrefetchTimeout}
              >
                <HistoryItem
                  historyItem={historyItem}
                  versionLabel={`V${historyItem.version ?? totalHistoryCount - index}`}
                  isLast={index === historyItems.length - 1}
                  mode={mode}
                  isSelected={isSelectedFor(historyItem.id)}
                  role={roleFor(historyItem.id)}
                  onSelect={handleSelect}
                  onSetBase={handleSetBase}
                  onSetTarget={handleSetTarget}
                  onRestore={canRestore ? handleRestore : undefined}
                  canSetBase={
                    roleFor(historyItem.id) === "base" ||
                    canAssignBase(selection, historyItem.id, orderedIds)
                  }
                  canSetTarget={
                    roleFor(historyItem.id) === "target" ||
                    canAssignTarget(selection, historyItem.id, orderedIds)
                  }
                />
              </div>
            ))
          )}

          {hasNextPage && <div ref={loadMoreRef} style={{ height: 1 }} />}
          {isFetchingNextPage && (
            <Center py="sm">
              <Loader size="sm" />
            </Center>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}

export default HistoryList;
