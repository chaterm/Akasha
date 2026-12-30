import { Menu } from "@mantine/core";
import { IconAlignLeft } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import {
  TEXT_ALIGN_ITEMS,
  type TextAlignValue,
} from "./text-align-items";

export function TextAlignmentSubmenu({
  onChange,
}: {
  onChange: (align: TextAlignValue) => void;
}) {
  const { t } = useTranslation();
  return (
    <Menu.Sub position="right-start">
      <Menu.Sub.Target>
        <Menu.Sub.Item leftSection={<IconAlignLeft size={16} />}>
          {t("Text alignment")}
        </Menu.Sub.Item>
      </Menu.Sub.Target>
      <Menu.Sub.Dropdown>
        {TEXT_ALIGN_ITEMS.map((item) => {
          const ItemIcon = item.icon;
          return (
            <Menu.Item
              key={item.value}
              leftSection={<ItemIcon size={16} />}
              onClick={() => onChange(item.value)}
            >
              {t(item.label)}
            </Menu.Item>
          );
        })}
      </Menu.Sub.Dropdown>
    </Menu.Sub>
  );
}
