import { Menu } from "@mantine/core";
import { IconTrashX } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";

export function DeleteTableMenuItem({
  disabled,
  onClick,
}: {
  disabled: boolean;
  onClick: () => void;
}) {
  const { t } = useTranslation();

  return (
    <>
      <Menu.Divider />
      <Menu.Item
        color="red"
        disabled={disabled}
        leftSection={<IconTrashX size={16} />}
        onClick={onClick}
      >
        {t("Delete table")}
      </Menu.Item>
    </>
  );
}
