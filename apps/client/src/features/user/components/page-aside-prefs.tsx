import { userAtom } from "@/features/user/atoms/current-user-atom";
import { updateUser } from "@/features/user/services/user-service";
import {
  ResponsiveSettingsRow,
  ResponsiveSettingsContent,
  ResponsiveSettingsControl,
} from "@/components/ui/responsive-settings-row";
import { notifyError } from "@/lib/errors";
import { Divider, Switch, Text } from "@mantine/core";
import { useAtom } from "jotai";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

type AsidePreference = "openPageTocByDefault" | "openPageCommentsByDefault";

export default function PageAsidePrefs() {
  const { t } = useTranslation();
  const id = useId();
  const [user, setUser] = useAtom(userAtom);
  const [isSaving, setIsSaving] = useState(false);

  async function handleChange(key: AsidePreference, expanded: boolean) {
    setIsSaving(true);
    try {
      const updatedUser = await updateUser({
        [key]: expanded,
      });
      setUser(updatedUser);
    } catch (error) {
      notifyError(error, "Failed to update setting");
    } finally {
      setIsSaving(false);
    }
  }

  function renderPreference(
    key: AsidePreference,
    label: string,
    description: string,
  ) {
    const switchId = `${id}-${key}`;
    const descriptionId = `${switchId}-description`;
    return (
      <ResponsiveSettingsRow>
        <ResponsiveSettingsContent>
          <Text
            component="label"
            htmlFor={switchId}
            size="md"
            style={{ cursor: "pointer" }}
          >
            {label}
          </Text>
          <Text id={descriptionId} size="sm" c="dimmed">
            {description}
          </Text>
        </ResponsiveSettingsContent>

        <ResponsiveSettingsControl>
          <Switch
            id={switchId}
            checked={user?.settings?.preferences?.[key] === true}
            disabled={!user || isSaving}
            onChange={(event) =>
              void handleChange(key, event.currentTarget.checked)
            }
            aria-describedby={descriptionId}
          />
        </ResponsiveSettingsControl>
      </ResponsiveSettingsRow>
    );
  }

  return (
    <>
      {renderPreference(
        "openPageTocByDefault",
        t("Open page table of contents by default"),
        t("Open the table of contents on the right when viewing a page."),
      )}
      <Divider my="md" />
      {renderPreference(
        "openPageCommentsByDefault",
        t("Open page comments by default"),
        t(
          "Show comments on the right when opening a page. If both options are on, comments take priority over the table of contents.",
        ),
      )}
    </>
  );
}
