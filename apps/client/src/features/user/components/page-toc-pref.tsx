import { userAtom } from "@/features/user/atoms/current-user-atom";
import { updateUser } from "@/features/user/services/user-service";
import {
  ResponsiveSettingsRow,
  ResponsiveSettingsContent,
  ResponsiveSettingsControl,
} from "@/components/ui/responsive-settings-row";
import { notifyError } from "@/lib/errors";
import { Switch, Text } from "@mantine/core";
import { useAtom } from "jotai";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

export default function PageTocPref() {
  const { t } = useTranslation();
  const switchId = useId();
  const descriptionId = useId();
  const [user, setUser] = useAtom(userAtom);
  const [isSaving, setIsSaving] = useState(false);

  async function handleChange(expanded: boolean) {
    setIsSaving(true);
    try {
      const updatedUser = await updateUser({
        openPageTocByDefault: expanded,
      });
      setUser(updatedUser);
    } catch (error) {
      notifyError(error, "Failed to update setting");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <ResponsiveSettingsRow>
      <ResponsiveSettingsContent>
        <Text
          component="label"
          htmlFor={switchId}
          size="md"
          style={{ cursor: "pointer" }}
        >
          {t("Open page table of contents by default")}
        </Text>
        <Text id={descriptionId} size="sm" c="dimmed">
          {t("Open the table of contents on the right when viewing a page.")}
        </Text>
      </ResponsiveSettingsContent>

      <ResponsiveSettingsControl>
        <Switch
          id={switchId}
          checked={user?.settings?.preferences?.openPageTocByDefault === true}
          disabled={!user || isSaving}
          onChange={(event) => void handleChange(event.currentTarget.checked)}
          aria-describedby={descriptionId}
        />
      </ResponsiveSettingsControl>
    </ResponsiveSettingsRow>
  );
}
