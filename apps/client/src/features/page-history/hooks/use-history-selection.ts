import { useMemo } from "react";
import { useAtomValue } from "jotai";
import {
  browseHistoryIdAtom,
  compareBaseIdAtom,
  compareTargetIdAtom,
  currentVersionId,
  historyModeAtom,
} from "@/features/page-history/atoms/history-atoms";
import { usePageHistoryListQuery } from "@/features/page-history/queries/page-history-query";
import type { HistoryVersionRef } from "@/features/page-history/components/history-view";

export function useHistorySelection(pageId: string) {
  const mode = useAtomValue(historyModeAtom);
  const browseHistoryId = useAtomValue(browseHistoryIdAtom);
  const baseId = useAtomValue(compareBaseIdAtom);
  const targetId = useAtomValue(compareTargetIdAtom);

  const { data: pageHistoryData, isLoading } = usePageHistoryListQuery(pageId);

  const historyItems = useMemo(
    () => pageHistoryData?.pages.flatMap((page) => page.items) ?? [],
    [pageHistoryData],
  );

  const orderedIds = useMemo(
    () => [currentVersionId, ...historyItems.map((item) => item.id)],
    [historyItems],
  );

  const isCompare = mode === "compare";
  const pairReady = isCompare && !!baseId && !!targetId && baseId !== targetId;

  const toRef = (id: string | null): HistoryVersionRef | null =>
    id ? { id, isCurrent: id === currentVersionId } : null;

  const targetRef = isCompare
    ? pairReady
      ? toRef(targetId)
      : null
    : toRef(browseHistoryId || currentVersionId);
  const baseRef = isCompare && pairReady ? toRef(baseId) : null;

  return {
    mode,
    browseHistoryId,
    baseId,
    targetId,
    historyItems,
    totalHistoryCount:
      pageHistoryData?.pages[0]?.meta.total ?? historyItems.length,
    orderedIds,
    isLoading,
    isCompare,
    pairReady,
    targetRef,
    baseRef,
  };
}
