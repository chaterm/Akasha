import { Tooltip } from "@mantine/core";
import {
  IconArrowDown,
  IconArrowUp,
  IconArrowsDiagonal,
  IconColumnInsertLeft,
  IconColumnInsertRight,
  IconColumnRemove,
  IconEraser,
  IconRowInsertBottom,
  IconRowInsertTop,
  IconRowRemove,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type { DatabaseAlign } from "@docmost/editor-ext";
import { DatabaseFloatingBar } from "./database-action-toolbar";
import { TextAlignPopover } from "@/features/editor/components/common/text-align-popover";
import { ToolbarIconButton } from "@/features/editor/components/common/toolbar-icon-button";
import classes from "./database.module.css";

export interface DatabaseRowActionBarActions {
  onAlign: (align: DatabaseAlign) => void;
  onClearCell: () => void;
  onAddColumnLeft: () => void;
  onAddColumnRight: () => void;
  onDeleteColumn: () => void;
  onInsertAbove: () => void;
  onInsertBelow: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDeleteRow: () => void;
  onExpandDetails: () => void;
}

interface DatabaseRowActionBarProps {
  anchor: HTMLElement | null;
  align: DatabaseAlign | null;
  canAddColumnLeft: boolean;
  canDeleteColumn: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  moveBlocked: string | null;
  actions: DatabaseRowActionBarActions;
}

export function DatabaseRowActionBar({
  anchor,
  align,
  canAddColumnLeft,
  canDeleteColumn,
  canMoveUp,
  canMoveDown,
  moveBlocked,
  actions,
}: DatabaseRowActionBarProps) {
  const { t } = useTranslation();

  return (
    <DatabaseFloatingBar anchor={anchor} label={t("Row actions")}>
      <TextAlignPopover
        value={align}
        onChange={actions.onAlign}
        position="bottom"
      />
      <ToolbarIconButton
        label={t("Clear cell")}
        onClick={actions.onClearCell}
      >
        <IconEraser size={18} />
      </ToolbarIconButton>
      <div className={classes.rowActionDivider} />
      <ToolbarIconButton
        label={t("Add column left")}
        disabled={!canAddColumnLeft}
        onClick={actions.onAddColumnLeft}
      >
        <IconColumnInsertLeft size={18} />
      </ToolbarIconButton>
      <ToolbarIconButton
        label={t("Add column right")}
        onClick={actions.onAddColumnRight}
      >
        <IconColumnInsertRight size={18} />
      </ToolbarIconButton>
      <ToolbarIconButton
        label={t("Delete current column")}
        disabled={!canDeleteColumn}
        onClick={actions.onDeleteColumn}
      >
        <IconColumnRemove size={18} />
      </ToolbarIconButton>
      <div className={classes.rowActionDivider} />
      <ToolbarIconButton
        label={t("Add row above")}
        onClick={actions.onInsertAbove}
      >
        <IconRowInsertTop size={18} />
      </ToolbarIconButton>
      <ToolbarIconButton
        label={t("Add row below")}
        onClick={actions.onInsertBelow}
      >
        <IconRowInsertBottom size={18} />
      </ToolbarIconButton>
      <ToolbarIconButton
        label={t("Delete current row")}
        onClick={actions.onDeleteRow}
      >
        <IconRowRemove size={18} />
      </ToolbarIconButton>
      <div className={classes.rowActionDivider} />
      <Tooltip
        label={moveBlocked ?? t("Move row up")}
        disabled={!moveBlocked}
        withinPortal
      >
        <span className={classes.rowActionSlot}>
          <ToolbarIconButton
            label={t("Move row up")}
            disabled={!canMoveUp || !!moveBlocked}
            onClick={actions.onMoveUp}
          >
            <IconArrowUp size={18} />
          </ToolbarIconButton>
        </span>
      </Tooltip>
      <Tooltip
        label={moveBlocked ?? t("Move row down")}
        disabled={!moveBlocked}
        withinPortal
      >
        <span className={classes.rowActionSlot}>
          <ToolbarIconButton
            label={t("Move row down")}
            disabled={!canMoveDown || !!moveBlocked}
            onClick={actions.onMoveDown}
          >
            <IconArrowDown size={18} />
          </ToolbarIconButton>
        </span>
      </Tooltip>
      <div className={classes.rowActionDivider} />
      <ToolbarIconButton
        label={t("Open details")}
        onClick={actions.onExpandDetails}
      >
        <IconArrowsDiagonal size={18} />
      </ToolbarIconButton>
    </DatabaseFloatingBar>
  );
}
