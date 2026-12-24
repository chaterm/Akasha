import { Group, Modal, Text } from "@mantine/core";
import { IconHistory } from "@tabler/icons-react";
import { useAtom, useAtomValue } from "jotai";
import { lightboxRequestAtom } from "@/features/editor/atoms/editor-atoms";
import { historyAtoms } from "@/features/page-history/atoms/history-atoms";
import HistoryModalBody from "@/features/page-history/components/history-modal-body";
import HistoryModalMobile from "@/features/page-history/components/history-modal-mobile";
import { useTranslation } from "react-i18next";
import { useMediaQuery } from "@mantine/hooks";
import classes from "./css/history.module.css";

interface Props {
  pageId: string;
}

export default function HistoryModal({ pageId }: Props) {
  const { t } = useTranslation();
  const [isModalOpen, setModalOpen] = useAtom(historyAtoms);
  const mediaPreviewOpen = !!useAtomValue(lightboxRequestAtom);
  const isMobile = useMediaQuery("(max-width: 800px)");

  if (isMobile) {
    return (
      <Modal.Root
        opened={isModalOpen}
        onClose={() => setModalOpen(false)}
        closeOnEscape={!mediaPreviewOpen}
        trapFocus={!mediaPreviewOpen}
        fullScreen
        aria-label={t("Page history")}
      >
        <Modal.Overlay />
        <Modal.Content style={{ overflow: "hidden" }}>
          <Modal.Header>
            <Modal.Title>
              <Group gap={8} wrap="nowrap">
                <IconHistory
                  size={17}
                  stroke={2}
                  color="var(--mantine-color-indigo-6)"
                />
                <Text size="md" fw={600}>
                  {t("Page history")}
                </Text>
              </Group>
            </Modal.Title>
            <Modal.CloseButton aria-label={t("Close")} />
          </Modal.Header>
          <Modal.Body
            p={0}
            style={{ height: "calc(100vh - 60px)", overflow: "hidden" }}
          >
            <HistoryModalMobile pageId={pageId} />
          </Modal.Body>
        </Modal.Content>
      </Modal.Root>
    );
  }

  return (
    <Modal.Root
      size={1400}
      opened={isModalOpen}
      onClose={() => setModalOpen(false)}
      closeOnEscape={!mediaPreviewOpen}
      trapFocus={!mediaPreviewOpen}
      aria-label={t("Page history")}
    >
      <Modal.Overlay />
      <Modal.Content
        style={{
          overflow: "hidden",
          maxHeight: "calc(100dvh - 16px)",
        }}
      >
        <Modal.Header className={classes.modalHeader}>
          <Modal.Title>
            <Group gap={10} wrap="nowrap">
              <IconHistory
                size={17}
                stroke={2}
                color="var(--mantine-color-indigo-6)"
              />
              <Text size="md" fw={600}>
                {t("Page history")}
              </Text>
            </Group>
          </Modal.Title>
          <Modal.CloseButton aria-label={t("Close")} />
        </Modal.Header>
        <Modal.Body p={0}>
          <HistoryModalBody pageId={pageId} />
        </Modal.Body>
      </Modal.Content>
    </Modal.Root>
  );
}
