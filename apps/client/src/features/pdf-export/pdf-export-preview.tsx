import {
  Alert,
  Button,
  Center,
  Group,
  Loader,
  Select,
  Stack,
  Text,
} from "@mantine/core";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PdfExportPage } from "./pdf-export-files";

interface PdfExportPreviewProps {
  pages: PdfExportPage[];
  fileName: string;
  isArchive: boolean;
  fitWidth: boolean;
  onBack: () => void;
  onDownload: () => void;
}

export default function PdfExportPreview({
  pages,
  fileName,
  isArchive,
  fitWidth,
  onBack,
  onDownload,
}: PdfExportPreviewProps) {
  const { t } = useTranslation();
  const [selectedPage, setSelectedPage] = useState(pages[0].path);
  const page = pages.find((page) => page.path === selectedPage) ?? pages[0];
  const [preview, setPreview] = useState<{
    page: PdfExportPage;
    url?: string;
  }>();
  const [loadedUrl, setLoadedUrl] = useState<string>();
  const currentPreview = preview?.page === page ? preview : undefined;

  useEffect(() => {
    let cancelled = false;
    let url: string | undefined;

    page
      .load()
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setPreview({ page, url });
      })
      .catch(() => {
        if (!cancelled) setPreview({ page });
      });

    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [page]);

  const viewerHeight = "min(65dvh, 56rem)";

  return (
    <Stack gap="sm">
      {pages.length > 1 ? (
        <Select
          aria-label={t("Preview page")}
          value={page.path}
          onChange={(value) => {
            if (!value || value === selectedPage) return;
            setPreview(undefined);
            setLoadedUrl(undefined);
            setSelectedPage(value);
          }}
          data={pages.map(({ path }) => path)}
          allowDeselect={false}
          searchable
        />
      ) : (
        <Text size="sm" truncate title={fileName}>
          {fileName}
        </Text>
      )}

      {currentPreview?.url ? (
        <iframe
          title={t("PDF preview")}
          src={`${currentPreview.url}#toolbar=0${fitWidth ? "&view=FitH" : ""}`}
          onLoad={() => setLoadedUrl(currentPreview.url)}
          style={{
            display: "block",
            width: "100%",
            height: viewerHeight,
            border: 0,
          }}
        />
      ) : currentPreview ? (
        <Alert color="red">{t("PDF preview failed to load")}</Alert>
      ) : (
        <Center h={viewerHeight}>
          <Loader aria-label={t("Loading")} />
        </Center>
      )}

      <Group justify="flex-end" wrap="nowrap">
        <Button variant="default" onClick={onBack}>
          {t("Back")}
        </Button>
        <Button
          disabled={!currentPreview?.url || loadedUrl !== currentPreview.url}
          onClick={onDownload}
        >
          {isArchive ? t("Download ZIP") : t("Download PDF")}
        </Button>
      </Group>
    </Stack>
  );
}
