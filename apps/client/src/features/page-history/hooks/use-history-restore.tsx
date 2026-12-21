import { useAtomValue, useSetAtom } from "jotai";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Text } from "@mantine/core";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { useParams } from "react-router-dom";
import {
  browseHistoryIdAtom,
  currentVersionId,
  historyAtoms,
} from "@/features/page-history/atoms/history-atoms";
import { fetchPageHistory } from "@/features/page-history/queries/page-history-query";
import { IPageHistory } from "@/features/page-history/types/page.types";
import {
  pageEditorAtom,
  titleEditorAtom,
} from "@/features/editor/atoms/editor-atoms";
import {
  PageEditMode,
  usePageEditMode,
} from "@/features/editor/page-edit-mode-context";
import { useSpaceAbility } from "@/features/space/permissions/use-space-ability";
import { useSpaceQuery } from "@/features/space/queries/space-query";
import {
  SpaceCaslAction,
  SpaceCaslSubject,
} from "@/features/space/permissions/permissions.type";

export function useHistoryRestore() {
  const { t } = useTranslation();
  const { pageEditMode } = usePageEditMode();

  const browseHistoryId = useAtomValue(browseHistoryIdAtom);
  const mainEditor = useAtomValue(pageEditorAtom);
  const mainEditorTitle = useAtomValue(titleEditorAtom);
  const setHistoryModalOpen = useSetAtom(historyAtoms);

  const { spaceSlug } = useParams();
  const { data: space } = useSpaceQuery(spaceSlug);
  const spaceAbility = useSpaceAbility(space?.membership?.permissions);

  const canRestore = spaceAbility.can(
    SpaceCaslAction.Manage,
    SpaceCaslSubject.Page,
  );

  const handleRestore = useCallback(
    async (historyId: string) => {
      // Restoring writes into the collab editor, which only accepts edits in
      // edit mode. In read mode the change is silently discarded, so ask the
      // user to switch to edit mode first.
      if (pageEditMode !== PageEditMode.Edit) {
        notifications.show({
          message: t("Switch to edit mode to restore a version."),
          color: "yellow",
        });
        return;
      }

      let historyData: IPageHistory;
      try {
        historyData = await fetchPageHistory(historyId);
      } catch {
        notifications.show({
          message: t("Error fetching page data."),
          color: "red",
        });
        return;
      }

      if (
        !mainEditor ||
        mainEditor.isDestroyed ||
        !mainEditorTitle ||
        mainEditorTitle.isDestroyed
      ) {
        return;
      }

      mainEditorTitle
        .chain()
        .clearContent()
        .setContent(historyData.title, { emitUpdate: true })
        .run();

      mainEditor
        .chain()
        .clearContent()
        .setContent(historyData.content)
        .run();

      setHistoryModalOpen(false);
      notifications.show({ message: t("Successfully restored") });
    },
    [mainEditor, mainEditorTitle, setHistoryModalOpen, pageEditMode, t],
  );

  const confirmRestore = useCallback(
    (historyId?: string) => {
      const targetId =
        historyId ??
        (browseHistoryId && browseHistoryId !== currentVersionId
          ? browseHistoryId
          : undefined);
      if (!targetId) return;

      modals.openConfirmModal({
        title: t("Please confirm your action"),
        children: (
          <Text size="sm">
            {t(
              "Are you sure you want to restore this version? Any changes not versioned will be lost.",
            )}
          </Text>
        ),
        labels: { confirm: t("Confirm"), cancel: t("Cancel") },
        onConfirm: () => handleRestore(targetId),
      });
    },
    [t, handleRestore, browseHistoryId],
  );

  return { canRestore, confirmRestore };
}
