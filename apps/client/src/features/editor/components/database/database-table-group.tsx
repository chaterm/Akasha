import { ActionIcon, Group, Text, UnstyledButton } from "@mantine/core";
import {
  IconChevronDown,
  IconChevronRight,
  IconGripVertical,
  IconPlus,
} from "@tabler/icons-react";
import type { PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import type { DatabaseColumn, DatabaseGroup } from "@docmost/editor-ext";
import type { DatabaseContext } from "./database-context";
import { GroupName } from "./database-kanban-group";
import classes from "./database.module.css";

export function DatabaseTableGroupRow({
  db,
  column,
  group,
  span,
  collapsed,
  dropTarget,
  dragging,
  dropBefore,
  dropAfter,
  onToggle,
  onAdd,
  onGripPointerDown,
}: {
  db: DatabaseContext;
  column: DatabaseColumn;
  group: DatabaseGroup;
  span: number;
  collapsed: boolean;
  dropTarget?: boolean;
  dragging?: boolean;
  dropBefore?: boolean;
  dropAfter?: boolean;
  onToggle: () => void;
  onAdd: () => void;
  onGripPointerDown?: (event: PointerEvent<HTMLElement>) => void;
}) {
  const { t } = useTranslation();
  const Chevron = collapsed ? IconChevronRight : IconChevronDown;
  return (
    <tr
      className={classes.groupRow}
      data-group-key={group.key}
      data-drop-target={dropTarget || undefined}
      data-dragging={dragging || undefined}
      data-drop-before={dropBefore || undefined}
      data-drop-after={dropAfter || undefined}
    >
      <td className={classes.gutterCell}>
        <div className={classes.gutter}>
          {db.editable && (
            <span
              className={`${classes.grip} ${classes.hoverAction}`}
              data-db-grip=""
              title={t("Drag to reorder")}
              onPointerDown={onGripPointerDown}
            >
              <IconGripVertical size={14} />
            </span>
          )}
        </div>
      </td>
      <td colSpan={span}>
        <Group gap={6} wrap="nowrap" className={classes.groupHeader}>
          <UnstyledButton
            className={classes.groupToggle}
            aria-label={collapsed ? t("Expand") : t("Collapse")}
            aria-expanded={!collapsed}
            onClick={onToggle}
          >
            <Chevron size={14} className={classes.menuIcon} />
            <GroupName column={column} group={group} />
          </UnstyledButton>
          <Text size="xs" c="dimmed">
            {group.rows.length}
          </Text>
          {db.editable && (
            <ActionIcon
              size="xs"
              variant="subtle"
              color="gray"
              className={classes.hoverAction}
              aria-label={t("New row")}
              title={t("New row")}
              onClick={onAdd}
            >
              <IconPlus size={12} />
            </ActionIcon>
          )}
        </Group>
      </td>
    </tr>
  );
}
