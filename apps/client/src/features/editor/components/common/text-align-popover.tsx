import { useState } from "react";
import {
  Button,
  Popover,
  ScrollArea,
} from "@mantine/core";
import { IconCheck } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import {
  TEXT_ALIGN_ITEMS,
  textAlignIcon,
  type TextAlignValue,
} from "./text-align-items";
import { ToolbarIconButton } from "./toolbar-icon-button";

export type { TextAlignValue } from "./text-align-items";

export function TextAlignPopover({
  value,
  onChange,
  position = "bottom",
}: {
  value: TextAlignValue | null;
  onChange: (align: TextAlignValue) => void;
  position?: "top" | "bottom";
}) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);
  const ActiveIcon = textAlignIcon(value);

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position={position}
      withinPortal
      withArrow
    >
      <Popover.Target>
        <ToolbarIconButton
          label={t("Text align")}
          withArrow
          tooltipDisabled={opened}
          onClick={() => setOpened((current) => !current)}
        >
          <ActiveIcon size={18} />
        </ToolbarIconButton>
      </Popover.Target>

      <Popover.Dropdown
        data-text-align-popover=""
        p={4}
        onMouseDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <ScrollArea.Autosize type="scroll" mah={300}>
          <Button.Group orientation="vertical">
            {TEXT_ALIGN_ITEMS.map((item) => {
              const ItemIcon = item.icon;
              return (
                <Button
                  key={item.value}
                  variant="default"
                  leftSection={<ItemIcon size={16} />}
                  rightSection={
                    value === item.value && <IconCheck size={16} />
                  }
                  justify="left"
                  fullWidth
                  onClick={() => {
                    onChange(item.value);
                    setOpened(false);
                  }}
                  style={{ border: "none" }}
                >
                  {t(item.label)}
                </Button>
              );
            })}
          </Button.Group>
        </ScrollArea.Autosize>
      </Popover.Dropdown>
    </Popover>
  );
}
