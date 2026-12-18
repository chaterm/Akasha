import { memo } from "react";
import clsx from "clsx";
import { CustomAvatar } from "@/components/ui/custom-avatar.tsx";
import { useTranslation } from "react-i18next";
import type { HistoryMode } from "@/features/page-history/atoms/history-atoms";
import classes from "./css/history.module.css";

export type VersionRole = "base" | "target" | null;

interface VersionCardProps {
  id: string;
  tag: string;
  name: string;
  authorName?: string | null;
  authorAvatarUrl?: string | null;
  timeLabel: string;
  isCurrent?: boolean;
  isLast?: boolean;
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

export const VersionCard = memo(function VersionCard({
  id,
  tag,
  name,
  authorName,
  authorAvatarUrl,
  timeLabel,
  isCurrent = false,
  isLast = false,
  mode,
  isSelected,
  role,
  onSelect,
  onSetBase,
  onSetTarget,
  canSetBase = true,
  canSetTarget = true,
  onRestore,
}: VersionCardProps) {
  const { t } = useTranslation();

  return (
    <div
      className={clsx(classes.versionCard, {
        [classes.currentCard]: isCurrent,
        [classes.selected]: isSelected,
        [classes.baseCard]: mode === "compare" && role === "base",
        [classes.targetCard]: mode === "compare" && role === "target",
      })}
      role="button"
      tabIndex={0}
      aria-pressed={isSelected}
      onClick={() => onSelect(id)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(id);
        }
      }}
    >
      {mode === "compare" && role === "target" && (
        <span className={clsx(classes.pairBadge, classes.targetBadge)}>
          {t("Comparison target B")}
        </span>
      )}
      {mode === "compare" && role === "base" && (
        <span className={clsx(classes.pairBadge, classes.baseBadge)}>
          {t("Baseline A")}
        </span>
      )}

      <div className={classes.rail}>
        <span className={classes.dot} />
        {!isLast && <span className={classes.railLine} />}
      </div>

      <div className={classes.versionContent}>
        <div className={classes.versionButton}>
          <div className={classes.versionTop}>
            <span className={classes.versionTag}>{tag}</span>
            <span className={classes.versionName}>{name}</span>
          </div>
          <div className={classes.versionMeta}>
            <CustomAvatar
              size="xs"
              avatarUrl={authorAvatarUrl}
              name={authorName}
            />
            <span className={classes.versionAuthor}>
              {authorName || t("Unknown user")}
            </span>
            <span className={classes.versionTime}>{timeLabel}</span>
          </div>
        </div>

        {mode === "compare" ? (
          <div className={classes.compareActions}>
            <button
              type="button"
              className={clsx(classes.miniBtn, {
                [classes.miniBtnPrimary]: role === "base",
              })}
              disabled={!canSetBase}
              onClick={(event) => {
                event.stopPropagation();
                onSetBase(id);
              }}
            >
              {t("Set as baseline A")}
            </button>
            <button
              type="button"
              className={clsx(classes.miniBtn, {
                [classes.miniBtnPrimary]: role === "target",
              })}
              disabled={!canSetTarget}
              onClick={(event) => {
                event.stopPropagation();
                onSetTarget(id);
              }}
            >
              {t("Set as comparison target B")}
            </button>
          </div>
        ) : (
          onRestore && (
            <div className={classes.browseActions}>
              <button
                type="button"
                className={classes.miniBtn}
                onClick={(event) => {
                  event.stopPropagation();
                  onRestore(id);
                }}
              >
                {t("Restore this version")}
              </button>
            </div>
          )
        )}
      </div>
    </div>
  );
});
