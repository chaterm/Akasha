import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConfluenceXmlImport } from "./confluence-xml-import";

vi.mock("@/lib", () => ({ formatBytes: String }));
vi.mock("@/lib/config", () => ({ getFileImportSizeLimit: () => 1024 }));
vi.mock("@/lib/errors", () => ({ getErrorMessage: String }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, data: Record<string, number>) =>
      key.replace(/\{\{(\w+)\}\}/g, (_, name) => String(data[name])),
  }),
}));
vi.mock("@/features/page/services/page-service", () => ({
  importZip: async (
    _file: File,
    _space: string,
    _type: string,
    preview?: string,
  ) => ({ id: preview ? "apply" : "preview" }),
}));
vi.mock("@/features/file-task/services/file-task-service", () => ({
  getFileTaskById: async () => ({
    status: "success",
    metadata: {
      report: {
        pageVersions: 7,
        attachmentVersions: 5,
        pendingAttachmentVersions: 0,
        currentAttachments: 9,
        snapshotFiles: 6,
        historyOnlyAttachments: 1,
        insertedFiles: 0,
        insertedVersions: 0,
      },
    },
  }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("separates current file reuse from new historical attachments on retries", async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider env="test">
        <ConfluenceXmlImport spaceId="space" onBack={vi.fn()} />
      </MantineProvider>
    </QueryClientProvider>,
  );
  fireEvent.change(container.querySelector('input[type="file"]'), {
    target: { files: [new File(["data"], "export.zip")] },
  });
  fireEvent.click(screen.getByText("Preview XML import"));
  expect(
    await screen.findByText(
      /5 older attachment versions · 9 current attachments/,
    ),
  ).toBeTruthy();
  expect(
    screen.getByText("New historical attachments to import: 0"),
  ).toBeTruthy();
  expect(
    screen.getByText(/Current attachments reused by page versions: 6/),
  ).toBeTruthy();
  expect(
    screen.getByText("Additional files archived for historical pages only: 1"),
  ).toBeTruthy();
  fireEvent.click(screen.getByText("Confirm history import"));
  expect(
    await screen.findByText(
      "Added 0 page versions and 0 historical attachments.",
    ),
  ).toBeTruthy();
});
