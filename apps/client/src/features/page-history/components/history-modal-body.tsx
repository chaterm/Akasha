import {
  ActionIcon,
  Center,
  Loader,
  Paper,
  ScrollArea,
  Text,
  Group,
} from "@mantine/core";
import HistoryList from "@/features/page-history/components/history-list";
import classes from "./css/history.module.css";
import { useAtomValue, useSetAtom } from "jotai";
import {
  compareBaseIdAtom,
  compareTargetIdAtom,
  currentVersionId,
  diffCountsAtom,
  diffStateAtom,
} from "@/features/page-history/atoms/history-atoms";
import HistoryView from "@/features/page-history/components/history-view";
import { useMemo, useRef } from "react";
import {
  IconArrowRight,
  IconArrowsExchange,
  IconChevronDown,
  IconChevronUp,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import {
  useCurrentPageVersion,
  useDiffNavigation,
  useHistoryReset,
  useHistorySelection,
} from "@/features/page-history/hooks";
import {
  isReverseComparison,
  swapCompareSelection,
} from "@/features/page-history/utils/compare-roles";

interface Props {
  pageId: string;
}

export default function HistoryModalBody({ pageId }: Props) {
  const { t } = useTranslation();
  const scrollViewportRef = useRef<HTMLDivElement>(null);

  const currentVersion = useCurrentPageVersion(pageId);
  const {
    browseHistoryId,
    baseId,
    targetId,
    historyItems,
    totalHistoryCount,
    orderedIds,
    isCompare,
    pairReady,
    targetRef,
    baseRef,
  } = useHistorySelection(pageId);
  const setBaseId = useSetAtom(compareBaseIdAtom);
  const setTargetId = useSetAtom(compareTargetIdAtom);
  const setDiffCounts = useSetAtom(diffCountsAtom);
  const diffCounts = useAtomValue(diffCountsAtom);
  const diffState = useAtomValue(diffStateAtom);

  useHistoryReset(pageId);
  const { currentChangeIndex, handlePrevChange, handleNextChange } =
    useDiffNavigation(scrollViewportRef);

  const versionLabelById = useMemo(
    () =>
      new Map(
        historyItems.map((item, index) => [
          item.id,
          `V${item.version ?? totalHistoryCount - index}`,
        ]),
      ),
    [historyItems, totalHistoryCount],
  );

  const labelFor = (id: string | null) => {
    if (!id) return t("Select a version");
    if (id === currentVersionId) return t("Current version");
    return versionLabelById.get(id) ?? t("Historical version");
  };

  const hasView = isCompare ? pairReady : !!targetRef;
  const isReverse =
    pairReady && isReverseComparison(orderedIds, { baseId, targetId });

  const handleClearCompare = () => {
    setBaseId("");
    setTargetId("");
    setDiffCounts(null);
  };

  const handleSwapCompare = () => {
    const next = swapCompareSelection({ baseId, targetId });
    setBaseId(next.baseId);
    setTargetId(next.targetId);
    setDiffCounts(null);
  };

  const browsingCurrent =
    !isCompare && (browseHistoryId || currentVersionId) === currentVersionId;

  return (
    <div className={classes.sidebarFlex}>
      <nav className={classes.sidebar}>
        <div className={classes.sidebarMain}>
          <HistoryList pageId={pageId} currentVersion={currentVersion} />
        </div>
      </nav>

      <div className={classes.sidebarRight}>
        {isCompare ? (
          <div className={classes.compareBar}>
            <div className={classes.compareTitle}>
              <span className={classes.headerDot} />
              {t("Version comparison")}
              {pairReady && (
                <ActionIcon
                  variant="subtle"
                  size="sm"
                  onClick={handleSwapCompare}
                  aria-label={t("Swap comparison direction")}
                  title={t("Swap comparison direction")}
                >
                  <IconArrowsExchange size={14} />
                </ActionIcon>
              )}
            </div>
            <div className={classes.pairRow}>
              <div className={classes.versionChip}>
                <span className={`${classes.chipRole} ${classes.chipRoleOld}`}>
                  {t("Baseline A")}
                </span>
                <span className={classes.chipLabel}>{labelFor(baseId)}</span>
              </div>
              <IconArrowRight size={14} className={classes.arrow} />
              <div className={classes.versionChip}>
                <span className={`${classes.chipRole} ${classes.chipRoleNew}`}>
                  {t("Comparison target B")}
                </span>
                <span className={classes.chipLabel}>{labelFor(targetId)}</span>
              </div>
            </div>
            <button
              type="button"
              className={classes.clearCompare}
              onClick={handleClearCompare}
            >
              {t("Clear selection")}
            </button>
          </div>
        ) : (
          <div className={classes.viewBar}>
            <div className={classes.viewTitle}>
              <span
                className={`${classes.headerDot} ${
                  browsingCurrent ? "" : classes.headerDotMuted
                }`}
              />
              {t("Browsing")}
            </div>
            <div className={classes.versionChip}>
              <span
                className={`${classes.chipRole} ${
                  browsingCurrent ? classes.chipRoleNew : classes.chipRoleOld
                }`}
              >
                {browsingCurrent ? t("Current") : t("Historical version")}
              </span>
              <span className={classes.chipLabel}>
                {labelFor(
                  browsingCurrent ? currentVersionId : browseHistoryId,
                )}
              </span>
            </div>
          </div>
        )}

        <ScrollArea
          className={classes.contentScroll}
          w="100%"
          scrollbarSize={5}
          viewportRef={scrollViewportRef}
        >
          <div className={classes.sidebarRightSection}>
            {isCompare && !pairReady && (
              <div className={`${classes.callout} ${classes.calloutNeutral}`}>
                <Text size="sm">
                  {t(
                    "Select two versions from the timeline to start comparing. The first selected version becomes baseline A and the second becomes comparison target B.",
                  )}
                </Text>
              </div>
            )}
            {isCompare && pairReady && (
              <div className={classes.callout}>
                <Text size="sm">
                  {isReverse
                    ? t(
                        "Reverse comparison: baseline A ({{base}}) is newer than comparison target B ({{target}}). Highlights show changes from the newer version back to the older version.",
                        {
                          base: labelFor(baseId),
                          target: labelFor(targetId),
                        },
                      )
                    : t(
                        "Comparing baseline A ({{base}}) to comparison target B ({{target}}). Green marks additions and red strikethrough marks deletions.",
                        {
                          base: labelFor(baseId),
                          target: labelFor(targetId),
                        },
                      )}
                </Text>
              </div>
            )}

            {hasView &&
              (diffState === "computing" ||
                diffState === "loadingPrevious") && (
                <div className={classes.diffProgressBar}>
                  <Loader size={14} />
                  <Text size="sm" c="dimmed">
                    {diffState === "loadingPrevious"
                      ? t("Loading previous version...")
                      : t("Analyzing changes...")}
                  </Text>
                </div>
              )}
            {hasView && diffState === "error" && (
              <div className={classes.diffProgressBar}>
                <Text size="sm" c="red">
                  {t(
                    "Unable to analyze changes. The document is still available.",
                  )}
                </Text>
              </div>
            )}
            {hasView && diffState === "tooLarge" && (
              <div className={classes.diffProgressBar}>
                <Text size="sm" c="dimmed">
                  {t(
                    "This version is too large for detailed change highlighting.",
                  )}
                </Text>
              </div>
            )}

            {hasView ? (
              <HistoryView
                target={targetRef}
                base={baseRef}
                currentVersion={currentVersion}
              />
            ) : (
              <Center py="xl">
                <Text size="sm" c="dimmed">
                  {t("Select two versions from the timeline to start comparing.")}
                </Text>
              </Center>
            )}
          </div>
        </ScrollArea>

        {isCompare && pairReady && (
          <Paper shadow="md" radius="xl" px="md" py="xs" className={classes.floatBar}>
            <Group gap="md" wrap="nowrap">
              {diffState === "computing" || diffState === "loadingPrevious" ? (
                <Loader size={14} />
              ) : (
                <Group gap="sm" wrap="nowrap">
                  <Text size="sm" className={classes.statAdd}>
                    +{diffCounts?.added ?? 0}
                  </Text>
                  <Text size="sm" className={classes.statDel}>
                    −{diffCounts?.deleted ?? 0}
                  </Text>
                </Group>
              )}
              {diffCounts && diffCounts.total > 0 && (
                <Group gap="xs" wrap="nowrap">
                  <Text size="sm" c="dimmed" style={{ whiteSpace: "nowrap" }}>
                    {currentChangeIndex} / {diffCounts.total}
                  </Text>
                  <ActionIcon variant="subtle" size="sm" onClick={handlePrevChange}>
                    <IconChevronUp size={16} />
                  </ActionIcon>
                  <ActionIcon variant="subtle" size="sm" onClick={handleNextChange}>
                    <IconChevronDown size={16} />
                  </ActionIcon>
                </Group>
              )}
            </Group>
          </Paper>
        )}
      </div>
    </div>
  );
}
