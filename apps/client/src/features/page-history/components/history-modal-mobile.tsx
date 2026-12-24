import {
  ActionIcon,
  Box,
  Button,
  ComboboxItem,
  Group,
  Paper,
  ScrollArea,
  Select,
  SegmentedControl,
  Text,
} from "@mantine/core";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import {
  browseHistoryIdAtom,
  compareBaseIdAtom,
  compareTargetIdAtom,
  currentVersionId,
  diffCountsAtom,
  historyModeAtom,
  HistoryMode,
} from "@/features/page-history/atoms/history-atoms";
import HistoryView from "@/features/page-history/components/history-view";
import { useMemo, useRef } from "react";
import {
  IconArrowsExchange,
  IconChevronDown,
  IconChevronUp,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { formattedDate } from "@/lib/time";
import {
  useCurrentPageVersion,
  useDiffNavigation,
  useHistoryReset,
  useHistoryRestore,
  useHistorySelection,
} from "@/features/page-history/hooks";
import classes from "./css/history-mobile.module.css";
import {
  canSetAsBase,
  canSetAsTarget,
  isReverseComparison,
  swapCompareSelection,
} from "@/features/page-history/utils/compare-roles";

interface Props {
  pageId: string;
}

type VersionSelectOption = ComboboxItem & { userName?: string };

export default function HistoryModalMobile({ pageId }: Props) {
  const { t } = useTranslation();
  const currentVersion = useCurrentPageVersion(pageId);

  const [mode, setMode] = useAtom(historyModeAtom);
  const [, setBrowseHistoryId] = useAtom(browseHistoryIdAtom);
  const {
    browseHistoryId,
    baseId,
    targetId,
    historyItems,
    totalHistoryCount,
    orderedIds,
    isLoading,
    isCompare,
    pairReady,
    targetRef,
    baseRef,
  } = useHistorySelection(pageId);
  const setBaseId = useSetAtom(compareBaseIdAtom);
  const setTargetId = useSetAtom(compareTargetIdAtom);
  const diffCounts = useAtomValue(diffCountsAtom);
  const setDiffCounts = useSetAtom(diffCountsAtom);

  const scrollViewportRef = useRef<HTMLDivElement>(null);

  const selectData = useMemo(() => {
    const items = [
      {
        value: currentVersionId,
        label: t("Current version"),
        userName: currentVersion.author?.name ?? "",
      },
      ...historyItems.map((item, index) => {
        const contributors = item.contributors;
        const hasContributors = contributors && contributors.length > 0;
        const names = hasContributors
          ? contributors.map((c) => c.name).join(", ")
          : (item.lastUpdatedBy?.name ?? "");
        const date = formattedDate(new Date(item.createdAt));
        return {
          value: item.id,
          label: `V${item.version ?? totalHistoryCount - index}`,
          userName: names ? `${date} · ${names}` : date,
        };
      }),
    ];
    return items;
  }, [historyItems, totalHistoryCount, currentVersion.author?.name, t]);

  const baseSelectData = useMemo(
    () =>
      selectData.map((item) => ({
        ...item,
        disabled: !canSetAsBase(orderedIds, item.value) || item.value === targetId,
      })),
    [selectData, orderedIds, targetId],
  );

  const targetSelectData = useMemo(
    () =>
      selectData.map((item) => ({
        ...item,
        disabled: !canSetAsTarget(orderedIds, baseId, item.value),
      })),
    [selectData, orderedIds, baseId],
  );

  useHistoryReset(pageId);
  const { canRestore, confirmRestore } = useHistoryRestore();
  const { currentChangeIndex, handlePrevChange, handleNextChange } =
    useDiffNavigation(scrollViewportRef);

  const renderOption = ({
    option,
    checked,
  }: {
    option: ComboboxItem;
    checked?: boolean;
  }) => {
    const { userName } = option as VersionSelectOption;
    return (
      <Group justify="space-between" wrap="nowrap" w="100%">
        <div>
          <Text size="sm">{option.label}</Text>
          <Text size="xs" c="dimmed">
            {userName}
          </Text>
        </div>
        {checked && <Text size="sm">✓</Text>}
      </Group>
    );
  };

  if (isLoading) {
    return null;
  }

  const selectedBrowseId = browseHistoryId || currentVersionId;
  const restoreTargetId =
    !isCompare && selectedBrowseId !== currentVersionId
      ? selectedBrowseId
      : null;
  const isReverse =
    pairReady && isReverseComparison(orderedIds, { baseId, targetId });

  const handleSwapCompare = () => {
    const next = swapCompareSelection({ baseId, targetId });
    setBaseId(next.baseId);
    setTargetId(next.targetId);
    setDiffCounts(null);
  };

  const handleModeChange = (value: string | null) => {
    const next = (value === "compare" ? "compare" : "browse") as HistoryMode;
    setMode(next);
    if (next === "compare" && !baseId && !targetId) {
      setBaseId(historyItems[0]?.id ?? "");
      setTargetId(currentVersionId);
    }
    if (next === "browse" && !browseHistoryId) {
      setBrowseHistoryId(currentVersionId);
    }
    setDiffCounts(null);
  };

  const labelFor = (id: string) =>
    selectData.find((item) => item.value === id)?.label ?? t("Select a version");

  const chipList = (
    <>
      <Group gap="xs" wrap="nowrap" mb="xs">
        <Text size="xs" c="dimmed" style={{ whiteSpace: "nowrap" }}>
          {t("Baseline A")}
        </Text>
        <Select
          size="xs"
          data={baseSelectData}
          value={baseId}
          onChange={(value) => {
            setBaseId(value ?? "");
            setDiffCounts(null);
          }}
          renderOption={renderOption}
          comboboxProps={{ withinPortal: false }}
          style={{ flex: 1 }}
        />
        <ActionIcon
          variant="subtle"
          size="sm"
          onClick={handleSwapCompare}
          disabled={!pairReady}
          aria-label={t("Swap comparison direction")}
          title={t("Swap comparison direction")}
        >
          <IconArrowsExchange size={14} />
        </ActionIcon>
        <Text size="xs" c="dimmed" style={{ whiteSpace: "nowrap" }}>
          {t("Comparison target B")}
        </Text>
        <Select
          size="xs"
          data={targetSelectData}
          value={targetId}
          onChange={(value) => {
            setTargetId(value ?? "");
            setDiffCounts(null);
          }}
          renderOption={renderOption}
          comboboxProps={{ withinPortal: false }}
          style={{ flex: 1 }}
        />
      </Group>
      {pairReady && isReverse && (
        <Text size="xs" c="dimmed" mb="xs">
          {t(
            "Reverse comparison: baseline A ({{base}}) is newer than comparison target B ({{target}}). Highlights show changes from the newer version back to the older version.",
            { base: labelFor(baseId), target: labelFor(targetId) },
          )}
        </Text>
      )}
    </>
  );

  return (
    <Box className={classes.container}>
      <Box className={classes.selectorWrapper}>
        <SegmentedControl
          fullWidth
          value={mode}
          onChange={handleModeChange}
          data={[
            { value: "browse", label: t("Browse versions") },
            { value: "compare", label: t("Compare versions") },
          ]}
        />
        <Box mt="xs">
          {isCompare ? (
            chipList
          ) : (
            <Select
              data={selectData}
              value={selectedBrowseId}
              onChange={(value) => value && setBrowseHistoryId(value)}
              placeholder={t("Select version")}
              checkIconPosition="right"
              maxDropdownHeight={300}
              renderOption={renderOption}
              comboboxProps={{ withinPortal: false }}
            />
          )}
        </Box>
      </Box>

      <ScrollArea
        className={classes.editorArea}
        viewportRef={scrollViewportRef}
        scrollbarSize={5}
      >
        <Box className={classes.editorContent}>
          {(isCompare ? pairReady : !!targetRef) ? (
            <HistoryView
              target={targetRef}
              base={baseRef}
              currentVersion={currentVersion}
            />
          ) : (
            <Text size="sm" c="dimmed" ta="center" py="xl">
              {t("Select two versions from the timeline to start comparing.")}
            </Text>
          )}
        </Box>
      </ScrollArea>

      {canRestore && restoreTargetId && (
        <Group className={classes.actionButtons} justify="flex-end" gap="sm">
          <Button variant="default" onClick={() => confirmRestore(restoreTargetId)}>
            {t("Restore this version")}
          </Button>
        </Group>
      )}

      {isCompare && pairReady && (
        <Paper
          shadow="sm"
          radius="xl"
          px="md"
          py="xs"
          className={classes.floatingBar}
        >
          <Group gap="sm" wrap="nowrap">
            <Text size="sm" className={classes.statAdd}>
              +{diffCounts?.added ?? 0}
            </Text>
            <Text size="sm" className={classes.statDel}>
              −{diffCounts?.deleted ?? 0}
            </Text>
            {diffCounts && diffCounts.total > 0 && (
              <Group gap={4} wrap="nowrap">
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
    </Box>
  );
}
