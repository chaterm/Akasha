import { Text } from "@mantine/core";
import {
  IconColumnRemove,
  IconEraser,
  IconRowRemove,
  IconX,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type { DatabaseAlign } from "@docmost/editor-ext";
import { DatabaseFloatingBar } from "./database-action-toolbar";
import { TextAlignPopover } from "@/features/editor/components/common/text-align-popover";
import { ToolbarIconButton } from "@/features/editor/components/common/toolbar-icon-button";
import classes from "./database.module.css";

interface DatabaseRangeBarActions {
  onAlign: (align: DatabaseAlign) => void;
  onClearContents: () => void;
  onDeleteRows: () => void;
  onDeleteColumns: () => void;
  onCancel: () => void;
}

export function DatabaseRangeBar({
  anchor,
  count,
  align,
  canDeleteColumns,
  actions,
}: {
  anchor: HTMLElement | null;
  count: number;
  align: DatabaseAlign | null;
  canDeleteColumns: boolean;
  actions: DatabaseRangeBarActions;
}) {
  const { t } = useTranslation();
  return (
    <DatabaseFloatingBar anchor={anchor} label={t("Range actions")}>
      <Text size="sm" fw={500} px={6}>
        {t("{{count}} cells selected", { count })}
      </Text>
      <TextAlignPopover
        value={align}
        onChange={actions.onAlign}
        position="bottom"
      />
      <ToolbarIconButton
        label={t("Clear cells")}
        onClick={actions.onClearContents}
      >
        <IconEraser size={18} />
      </ToolbarIconButton>
      <div className={classes.rowActionDivider} />
      <ToolbarIconButton
        label={t("Delete rows")}
        onClick={actions.onDeleteRows}
      >
        <IconRowRemove size={18} />
      </ToolbarIconButton>
      <ToolbarIconButton
        label={t("Delete columns")}
        disabled={!canDeleteColumns}
        onClick={actions.onDeleteColumns}
      >
        <IconColumnRemove size={18} />
      </ToolbarIconButton>
      <div className={classes.rowActionDivider} />
      <ToolbarIconButton label={t("Cancel")} onClick={actions.onCancel}>
        <IconX size={18} />
      </ToolbarIconButton>
    </DatabaseFloatingBar>
  );
}
