import {
  Modal,
  Button,
  Group,
  Text,
  Select,
  Switch,
  Divider,
} from "@mantine/core";
import { exportPage } from "@/features/page/services/page-service.ts";
import { useEffect, useRef, useState } from "react";
import { ExportFormat, PdfLayout } from "@/features/page/types/page.types.ts";
import { notifications } from "@mantine/notifications";
import { exportSpace } from "@/features/space/services/space-service";
import { useTranslation } from "react-i18next";
import { notifyError } from "@/lib/errors";
import { saveAs } from "file-saver";
import PdfExportPreview from "@/features/pdf-export/pdf-export-preview";
import {
  getPdfExportPages,
  type PdfExportPage,
} from "@/features/pdf-export/pdf-export-files";

interface ExportModalProps {
  id: string;
  type: "space" | "page";
  open: boolean;
  onClose: () => void;
}

type PendingPdfExport = {
  pageId: string;
  blob: Blob;
  fileName: string;
  pages: PdfExportPage[];
};

export default function ExportModal({
  id,
  type,
  open,
  onClose,
}: ExportModalProps) {
  const [selectedFormat, setFormat] = useState<ExportFormat>(
    ExportFormat.Markdown,
  );
  const [includeChildren, setIncludeChildren] = useState<boolean>(false);
  const [includeAttachments, setIncludeAttachments] = useState<boolean>(false);
  const [pdfLayout, setPdfLayout] = useState(PdfLayout.A4);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [pdfExport, setPdfExport] = useState<PendingPdfExport | null>(null);
  const request = useRef<AbortController | null>(null);
  const { t } = useTranslation();
  const spaceFormat =
    selectedFormat === ExportFormat.HTML
      ? ExportFormat.HTML
      : ExportFormat.Markdown;
  const format = type === "page" ? selectedFormat : spaceFormat;
  const preview =
    type === "page" && pdfExport?.pageId === id ? pdfExport : null;
  const isPdf = format === ExportFormat.PDF;

  useEffect(() => () => request.current?.abort(), [open, id, type]);

  const closeExport = () => {
    request.current?.abort();
    setPdfExport(null);
    setPdfLayout(PdfLayout.A4);
    onClose();
  };

  const finishDownload = () => {
    notifications.show({ message: t("Export successful") });
    closeExport();
  };

  const handleExport = async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setIsExporting(true);
    try {
      if (type === "page") {
        const file = await exportPage(
          {
            pageId: id,
            format,
            includeChildren,
            includeAttachments,
            ...(isPdf && { pdfLayout }),
          },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (isPdf) {
          const pages = await getPdfExportPages(file, id);
          if (!controller.signal.aborted)
            setPdfExport({ pageId: id, ...file, pages });
          return;
        }
        saveAs(file.blob, file.fileName);
      } else {
        await exportSpace({ spaceId: id, format: spaceFormat });
      }
      if (!controller.signal.aborted) finishDownload();
    } catch (err) {
      if (!controller.signal.aborted) notifyError(err, "Export failed");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setIsExporting(false);
      }
    }
  };

  const downloadPreview = () => {
    if (!preview) return;
    try {
      saveAs(preview.blob, preview.fileName);
      finishDownload();
    } catch (err) {
      notifyError(err, "Export failed");
    }
  };

  return (
    <Modal.Root
      opened={open}
      onClose={closeExport}
      size={preview ? "min(1050px, calc(100vw - 32px))" : 500}
      padding={preview ? "md" : "xl"}
      yOffset={preview ? "4dvh" : "10vh"}
      xOffset={0}
      mah={preview ? undefined : 400}
      onClick={(e) => e.stopPropagation()}
    >
      <Modal.Overlay />
      <Modal.Content style={{ overflow: "hidden" }}>
        <Modal.Header py={preview ? "xs" : 0}>
          <Modal.Title fw={500}>
            {preview ? t("PDF preview") : t(`Export ${type}`)}
          </Modal.Title>
          <Modal.CloseButton aria-label={t("Close")} />
        </Modal.Header>
        <Modal.Body>
          {preview ? (
            <PdfExportPreview
              pages={preview.pages}
              fileName={preview.fileName}
              isArchive={preview.blob.type === "application/zip"}
              fitWidth={pdfLayout === PdfLayout.Continuous}
              onBack={() => setPdfExport(null)}
              onDownload={downloadPreview}
            />
          ) : (
            <>
              <Group justify="space-between" wrap="nowrap">
                <div>
                  <Text size="md">{t("Format")}</Text>
                </div>
                <Select
                  data={[
                    { value: ExportFormat.Markdown, label: "Markdown" },
                    { value: ExportFormat.HTML, label: "HTML" },
                    ...(type === "page"
                      ? [
                          { value: ExportFormat.PDF, label: "PDF" },
                          { value: ExportFormat.Word, label: "Word (.docx)" },
                        ]
                      : []),
                  ]}
                  value={format}
                  onChange={(value) =>
                    value && setFormat(value as ExportFormat)
                  }
                  styles={{ wrapper: { maxWidth: 120 } }}
                  comboboxProps={{ width: "120" }}
                  allowDeselect={false}
                  withCheckIcon={false}
                  aria-label={t("Select export format")}
                />
              </Group>

              {isPdf && (
                <Group justify="space-between" wrap="nowrap" mt="md">
                  <Text size="md">{t("PDF layout")}</Text>
                  <Select
                    aria-label={t("PDF layout")}
                    value={pdfLayout}
                    onChange={(value) =>
                      value && setPdfLayout(value as PdfLayout)
                    }
                    allowDeselect={false}
                    data={[
                      { value: PdfLayout.A4, label: t("A4 pages") },
                      {
                        value: PdfLayout.Continuous,
                        label: t("Continuous long page"),
                      },
                    ]}
                  />
                </Group>
              )}

              {type === "page" && (
                <>
                  <Divider my="sm" />

                  <Group justify="space-between" wrap="nowrap">
                    <div>
                      <Text size="md">{t("Include subpages")}</Text>
                    </div>
                    <Switch
                      onChange={(event) =>
                        setIncludeChildren(event.currentTarget.checked)
                      }
                      checked={includeChildren}
                    />
                  </Group>

                  <Group justify="space-between" wrap="nowrap" mt="md">
                    <div>
                      <Text size="md">{t("Include attachments")}</Text>
                    </div>
                    <Switch
                      onChange={(event) =>
                        setIncludeAttachments(event.currentTarget.checked)
                      }
                      checked={includeAttachments}
                    />
                  </Group>
                </>
              )}

              <Group justify="center" mt="md">
                <Button onClick={closeExport} variant="default">
                  {t("Cancel")}
                </Button>
                <Button onClick={handleExport} loading={isExporting}>
                  {isPdf ? t("Preview") : t("Export")}
                </Button>
              </Group>
            </>
          )}
        </Modal.Body>
      </Modal.Content>
    </Modal.Root>
  );
}
