import { usePageHistoryQuery } from "@/features/page-history/queries/page-history-query";
import { HistoryEditor } from "@/features/page-history/components/history-editor";
import { useTranslation } from "react-i18next";
import { Center, Loader, Text } from "@mantine/core";
import { ErrorBoundary } from "react-error-boundary";
import type { CurrentPageVersion } from "@/features/page-history/hooks/use-current-page-version";
import { currentVersionId } from "@/features/page-history/atoms/history-atoms";

export interface HistoryVersionRef {
  id: string;
  isCurrent: boolean;
}

interface Props {
  target: HistoryVersionRef | null;
  base?: HistoryVersionRef | null;
  currentVersion: CurrentPageVersion;
}

function HistoryView({ target, base, currentVersion }: Props) {
  const { t } = useTranslation();

  const targetHistoryId = target && !target.isCurrent ? target.id : "";
  const baseHistoryId = base && !base.isCurrent ? base.id : "";

  const {
    data: targetData,
    isLoading: isTargetLoading,
    isError: isTargetError,
  } = usePageHistoryQuery(targetHistoryId, !!targetHistoryId);
  const {
    data: baseData,
    isLoading: isBaseLoading,
    isError: isBaseError,
  } = usePageHistoryQuery(baseHistoryId, !!baseHistoryId);

  if (!target) {
    return (
      <Center py="xl">
        <Text size="sm" c="dimmed">
          {t("Select a version to view")}
        </Text>
      </Center>
    );
  }

  const resolvedTarget =
    target.id === currentVersionId
      ? { title: currentVersion.title, content: currentVersion.content }
      : targetData;

  const resolvedBase =
    base?.id === currentVersionId
      ? { title: currentVersion.title, content: currentVersion.content }
      : baseData;

  if (isTargetLoading || (base && isBaseLoading)) {
    return (
      <Center py="xl">
        <Loader size="sm" />
      </Center>
    );
  }

  if (isTargetError || !resolvedTarget) {
    return <div>{t("Error fetching page data.")}</div>;
  }

  const previousTitle = base && !isBaseError ? resolvedBase?.title : undefined;

  return (
    <ErrorBoundary
      resetKeys={[target.id, base?.id]}
      fallback={<Text role="alert">{t("Error fetching page data.")}</Text>}
    >
      <HistoryEditor
        content={resolvedTarget.content}
        title={resolvedTarget.title}
        previousTitle={previousTitle}
        previousContent={
          base && !isBaseError ? resolvedBase?.content : undefined
        }
        prevHistoryId={base ? base.id : undefined}
        isPreviousLoading={!!base && isBaseLoading}
        isPreviousError={!!base && isBaseError}
      />
    </ErrorBoundary>
  );
}

export default HistoryView;
