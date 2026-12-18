import { useMemo } from "react";
import { formattedDate } from "@/lib/time";
import { useTranslation } from "react-i18next";
import { IPageHistory } from "@/features/page-history/types/page.types";
import {
  VersionCard,
  VersionRole,
} from "@/features/page-history/components/version-card";
import type { HistoryMode } from "@/features/page-history/atoms/history-atoms";

interface HistoryItemProps {
  historyItem: IPageHistory;
  versionLabel: string;
  isLast: boolean;
  mode: HistoryMode;
  isSelected: boolean;
  role: VersionRole;
  onSelect: (id: string) => void;
  onSetBase: (id: string) => void;
  onSetTarget: (id: string) => void;
  canSetBase?: boolean;
  canSetTarget?: boolean;
  onRestore?: (id: string) => void;
}

const HistoryItem = function HistoryItem({
  historyItem,
  versionLabel,
  isLast,
  mode,
  isSelected,
  role,
  onSelect,
  onSetBase,
  onSetTarget,
  canSetBase,
  canSetTarget,
  onRestore,
}: HistoryItemProps) {
  const { t } = useTranslation();

  const dateLabel = useMemo(
    () => formattedDate(new Date(historyItem.createdAt)),
    [historyItem.createdAt],
  );

  const contributors = historyItem.contributors;
  const hasContributors = contributors && contributors.length > 0;
  const primary = hasContributors
    ? contributors[0]
    : historyItem.lastUpdatedBy;
  const authorName = hasContributors
    ? contributors.length > 1
      ? `${primary.name} +${contributors.length - 1}`
      : primary.name
    : primary?.name;

  return (
    <VersionCard
      id={historyItem.id}
      tag={versionLabel}
      name={t("Saved snapshot")}
      authorName={authorName}
      authorAvatarUrl={primary?.avatarUrl}
      timeLabel={dateLabel}
      isLast={isLast}
      mode={mode}
      isSelected={isSelected}
      role={role}
      onSelect={onSelect}
      onSetBase={onSetBase}
      onSetTarget={onSetTarget}
      canSetBase={canSetBase}
      canSetTarget={canSetTarget}
      onRestore={onRestore}
    />
  );
};

export default HistoryItem;
