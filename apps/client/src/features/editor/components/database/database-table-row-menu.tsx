import { useState, type ReactNode } from "react";
import { ActionIcon, Menu } from "@mantine/core";
import {
  IconArrowDown,
  IconArrowUp,
  IconCopy,
  IconDots,
  IconEraser,
  IconFolder,
  IconRowInsertBottom,
  IconRowInsertTop,
  IconRowRemove,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { TextAlignmentSubmenu } from "@/features/editor/components/common/text-alignment-submenu";
import type { TextAlignValue } from "@/features/editor/components/common/text-align-items";
import classes from "./database.module.css";

export interface DatabaseGroupTarget {
  key: string;
  label: ReactNode;
}

interface DatabaseTableRowMenuProps {
  onAlign: (align: TextAlignValue) => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
  moveBlocked: string | null;
  onInsertAbove: () => void;
  onInsertBelow: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onClearRow: () => void;
  onDuplicateRow: () => void;
  groups: DatabaseGroupTarget[];
  currentGroupKey?: string | null;
  onMoveToGroup: (groupKey: string) => void;
  onDeleteRow: () => void;
  className?: string;
  size?: "xs" | "sm";
}

export function DatabaseTableRowMenu({
  onAlign,
  canMoveUp,
  canMoveDown,
  moveBlocked,
  onInsertAbove,
  onInsertBelow,
  onMoveUp,
  onMoveDown,
  onClearRow,
  onDuplicateRow,
  groups,
  currentGroupKey = null,
  onMoveToGroup,
  onDeleteRow,
  className,
  size = "sm",
}: DatabaseTableRowMenuProps) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);

  const trigger = (insideMenu: boolean) => (
    <ActionIcon
      size={size}
      variant="subtle"
      color="gray"
      className={className}
      data-visible={opened || undefined}
      aria-label={t("More")}
      title={moveBlocked ?? t("More")}
      onClick={(event) => {
        event.stopPropagation();
        if (!insideMenu) setOpened(true);
      }}
    >
      <IconDots size={size === "xs" ? 12 : 14} />
    </ActionIcon>
  );

  if (!opened) return trigger(false);

  const groupTargets = groups.filter(
    (group) => group.key !== currentGroupKey,
  );

  return (
    <Menu
      opened
      onChange={setOpened}
      position="bottom-start"
      width={220}
      shadow="md"
      withinPortal
    >
      <Menu.Target>{trigger(true)}</Menu.Target>
      <Menu.Dropdown className={classes.menu} p={4}>
        <TextAlignmentSubmenu onChange={onAlign} />
        <Menu.Divider />
        <Menu.Item
          leftSection={<IconRowInsertTop size={16} />}
          onClick={onInsertAbove}
        >
          {t("Insert row above")}
        </Menu.Item>
        <Menu.Item
          leftSection={<IconRowInsertBottom size={16} />}
          onClick={onInsertBelow}
        >
          {t("Insert row below")}
        </Menu.Item>
        <Menu.Item
          leftSection={<IconArrowUp size={16} />}
          disabled={!!moveBlocked || !canMoveUp}
          onClick={onMoveUp}
        >
          {t("Move row up")}
        </Menu.Item>
        <Menu.Item
          leftSection={<IconArrowDown size={16} />}
          disabled={!!moveBlocked || !canMoveDown}
          onClick={onMoveDown}
        >
          {t("Move row down")}
        </Menu.Item>
        {groupTargets.length > 0 && (
          <Menu.Sub position="right-start">
            <Menu.Sub.Target>
              <Menu.Sub.Item leftSection={<IconFolder size={16} />}>
                {t("Move to group")}
              </Menu.Sub.Item>
            </Menu.Sub.Target>
            <Menu.Sub.Dropdown>
              {groupTargets.map((group) => (
                <Menu.Item
                  key={group.key}
                  onClick={() => onMoveToGroup(group.key)}
                >
                  {group.label}
                </Menu.Item>
              ))}
            </Menu.Sub.Dropdown>
          </Menu.Sub>
        )}
        <Menu.Divider />
        <Menu.Item leftSection={<IconEraser size={16} />} onClick={onClearRow}>
          {t("Clear row")}
        </Menu.Item>
        <Menu.Item leftSection={<IconCopy size={16} />} onClick={onDuplicateRow}>
          {t("Copy row")}
        </Menu.Item>
        <Menu.Item
          leftSection={<IconRowRemove size={16} />}
          onClick={onDeleteRow}
        >
          {t("Delete row")}
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}
