import {
  Alert,
  Button,
  FileInput,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
} from "@mantine/core";
import { IconArchive, IconArrowLeft } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { getFileTaskById } from "@/features/file-task/services/file-task-service";
import { importZip } from "@/features/page/services/page-service";
import { getFileImportSizeLimit } from "@/lib/config";
import { getErrorMessage } from "@/lib/errors";
import { formatBytes } from "@/lib";

export function ConfluenceXmlImport({
  spaceId,
  onBack,
}: {
  spaceId: string;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [task, setTask] = useState<{ id: string; apply: boolean } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const taskQuery = useQuery({
    queryKey: ["confluence-xml-import", task?.id],
    queryFn: () => getFileTaskById(task.id),
    enabled: !!task,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "success" || status === "failed" ? false : 1800;
    },
  });
  const result = taskQuery.data;
  const report =
    result?.status === "success" ? result.metadata?.report : undefined;
  const processing =
    !!task && !taskQuery.isError && (!result || result.status === "processing");
  const busy = uploading || processing;
  const ready =
    !task?.apply &&
    !!report &&
    report.pageVersions + report.attachmentVersions > 0;

  useEffect(() => {
    if (!task?.apply || result?.status !== "success") return;
    queryClient.invalidateQueries({ queryKey: ["page-attachments"] });
    queryClient.invalidateQueries({ queryKey: ["page-history-list"] });
    queryClient.invalidateQueries({ queryKey: ["page-history"] });
    queryClient.invalidateQueries({ queryKey: ["page-history-diff"] });
  }, [queryClient, result?.status, task?.apply]);

  async function submit(apply: boolean) {
    if (!file || busy) return;
    const maxSize = getFileImportSizeLimit();
    if (file.size > maxSize) {
      setError(
        t("File exceeds the {{limit}} import limit", {
          limit: formatBytes(maxSize),
        }),
      );
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const response = await importZip(
        file,
        spaceId,
        "confluence-xml",
        apply ? task?.id : undefined,
      );
      setTask({ id: response.id, apply });
    } catch (err) {
      setError(getErrorMessage(err, t("Failed to upload import file")));
    } finally {
      setUploading(false);
    }
  }

  function selectFile(next: File | null) {
    setFile(next);
    setTask(null);
    setError(null);
  }

  return (
    <Stack gap="md" pt="sm">
      <Button
        variant="subtle"
        color="gray"
        size="compact-sm"
        style={{ alignSelf: "start" }}
        leftSection={<IconArrowLeft size={15} />}
        onClick={onBack}
        disabled={busy}
      >
        {t("Back to import formats")}
      </Button>
      <Group gap="xs" wrap="nowrap">
        <IconArchive size={22} aria-hidden />
        <Text fw={650}>{t("Confluence XML history import")}</Text>
      </Group>
      <Text size="sm" c="dimmed">
        {t(
          "Import the Confluence HTML export first. Then select the XML export ZIP. This only adds history to matching pages; it does not overwrite current content.",
        )}
      </Text>
      <FileInput
        value={file}
        onChange={selectFile}
        disabled={busy}
        accept=".zip,application/zip"
        label={t("Confluence XML export ZIP")}
        clearable
      />
      {busy && (
        <Group gap="xs" role="status">
          <Loader size="xs" />
          <Text size="sm">
            {uploading
              ? t("Uploading import file")
              : task?.apply
                ? t("Importing Confluence history…")
                : t("Checking the archive…")}
          </Text>
        </Group>
      )}
      {(error || result?.status === "failed" || taskQuery.isError) && (
        <Alert color="red" role="alert">
          {error ||
            (taskQuery.isError
              ? t("Could not load import status.")
              : t(result.errorMessage || "Page import failed"))}
          {task?.apply && (
            <Text size="sm" mt="xs">
              {t(
                "Some pages may have been imported. You can safely preview and import the same ZIP again.",
              )}
            </Text>
          )}
        </Alert>
      )}
      {report && (
        <Paper withBorder p="md">
          <Stack gap={5}>
            <Text fw={600} size="sm">
              {task.apply
                ? t("History import complete")
                : t("Preview · No data written")}
            </Text>
            {task.apply ? (
              <Text size="sm">
                {t(
                  "Added {{pages}} page versions and {{files}} historical attachments.",
                  {
                    pages: report.insertedVersions,
                    files: report.insertedFiles,
                  },
                )}
              </Text>
            ) : (
              <>
                <Text size="sm">
                  {t(
                    "Matched {{matched}} of {{total}} pages · {{denied}} not editable",
                    {
                      matched: report.matchedPages,
                      total: report.sourcePages,
                      denied: report.restrictedPages,
                    },
                  )}
                </Text>
                <Text size="sm">
                  {t(
                    "{{pages}} page versions · {{files}} older attachment versions · {{current}} current attachments in XML",
                    {
                      pages: report.pageVersions,
                      files: report.attachmentVersions,
                      current: report.currentAttachments,
                    },
                  )}
                </Text>
                <Text size="sm">
                  {t("New historical attachments to import: {{count}}", {
                    count: report.pendingAttachmentVersions,
                  })}
                </Text>
                {report.unmatchedPageIds?.length > 0 && (
                  <Text
                    size="xs"
                    c="dimmed"
                    style={{ overflowWrap: "anywhere" }}
                  >
                    {t("Unmatched Confluence page IDs (first 50): {{ids}}", {
                      ids: report.unmatchedPageIds.join(", "),
                    })}
                  </Text>
                )}
                <Text size="xs" c="dimmed">
                  {t(
                    "Skipped: {{bodies}} missing bodies, {{files}} missing files, {{drafts}} drafts, {{deleted}} deleted attachment records.",
                    {
                      bodies: report.missingBodies,
                      files: report.missingFiles,
                      drafts: report.draftsSkipped,
                      deleted: report.deletedAttachmentsSkipped,
                    },
                  )}
                </Text>
              </>
            )}
            <Text size="sm">
              {t(
                "Current attachments reused by page versions: {{count}}. Only historical attachments are added.",
                { count: report.snapshotFiles },
              )}
            </Text>
            {report.historyOnlyAttachments > 0 && (
              <Text size="sm">
                {t(
                  "Additional files archived for historical pages only: {{count}}",
                  {
                    count: report.historyOnlyAttachments,
                  },
                )}
              </Text>
            )}
            {report.unresolvedReferences > 0 && (
              <Text size="xs" c="dimmed">
                {t(
                  "{{total}} inline attachment references could not be resolved.",
                  { total: report.unresolvedReferences },
                )}
              </Text>
            )}
          </Stack>
        </Paper>
      )}
      {ready && (
        <Text size="xs" c="dimmed">
          {t(
            "Readers who can view the page can view its imported history. Confirming verifies and uploads the same ZIP again.",
          )}
        </Text>
      )}
      <Group justify="end">
        {ready ? (
          <Button onClick={() => submit(true)} disabled={busy}>
            {t("Confirm history import")}
          </Button>
        ) : !report ? (
          <Button onClick={() => submit(false)} disabled={busy || !file}>
            {t("Preview XML import")}
          </Button>
        ) : (
          <Button variant="default" onClick={() => selectFile(null)}>
            {t("Choose another ZIP")}
          </Button>
        )}
      </Group>
    </Stack>
  );
}
