import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { useEffect } from "react";
import {
  browseHistoryIdAtom,
  compareBaseIdAtom,
  compareTargetIdAtom,
  diffCountsAtom,
  diffStateAtom,
  historyModeAtom,
} from "@/features/page-history/atoms/history-atoms";

export function useHistoryReset(pageId: string) {
  const [, setMode] = useAtom(historyModeAtom);
  const [, setBrowseId] = useAtom(browseHistoryIdAtom);
  const setBaseId = useSetAtom(compareBaseIdAtom);
  const setTargetId = useSetAtom(compareTargetIdAtom);
  const [, setDiffCounts] = useAtom(diffCountsAtom);
  const [, setDiffState] = useAtom(diffStateAtom);

  useEffect(() => {
    const reset = () => {
      setMode("browse");
      setBrowseId("current");
      setBaseId("");
      setTargetId("");
      setDiffCounts(null);
      setDiffState("idle");
    };

    reset();
    return reset;
  }, [
    pageId,
    setMode,
    setBrowseId,
    setBaseId,
    setTargetId,
    setDiffCounts,
    setDiffState,
  ]);
}
