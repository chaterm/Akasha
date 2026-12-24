import { Modal, Text } from "@mantine/core";
import { useAtomValue } from "jotai";
import { useTranslation } from "react-i18next";
import ReadonlyPageEditor from "@/features/editor/readonly-page-editor.tsx";
import { lightboxRequestAtom } from "@/features/editor/atoms/editor-atoms";

interface Props {
  opened: boolean;
  onClose: () => void;
  pageTitle: string;
  pageContent: any;
}

export default function TrashPageContentModal({
  opened,
  onClose,
  pageTitle,
  pageContent,
}: Props) {
  const { t } = useTranslation();
  const mediaPreviewOpen = !!useAtomValue(lightboxRequestAtom);
  const title = pageTitle || t("Untitled");

  return (
    <Modal.Root
      size={1200}
      opened={opened}
      onClose={onClose}
      closeOnEscape={!mediaPreviewOpen}
      trapFocus={!mediaPreviewOpen}
      aria-label={t("Preview")}
    >
      <Modal.Overlay />
      <Modal.Content>
        <Modal.Header>
          <Modal.Title>
            <Text size="md" fw={500}>
              {t("Preview")}
            </Text>
          </Modal.Title>
          <Modal.CloseButton aria-label={t("Close")} />
        </Modal.Header>
        <Modal.Body p={0} h={650}>
          <ReadonlyPageEditor title={title} content={pageContent} />
        </Modal.Body>
      </Modal.Content>
    </Modal.Root>
  );
}
