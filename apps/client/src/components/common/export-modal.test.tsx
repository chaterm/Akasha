import { MantineProvider } from "@mantine/core";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveAs } from "file-saver";
import { exportPage } from "@/features/page/services/page-service";
import ExportModal from "./export-modal";

vi.mock("@/features/page/services/page-service", () => ({
  exportPage: vi.fn(),
}));
vi.mock("@/features/space/services/space-service", () => ({
  exportSpace: vi.fn(),
}));
vi.mock("@mantine/notifications", () => ({ notifications: { show: vi.fn() } }));
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }));
vi.mock("file-saver", () => ({ saveAs: vi.fn() }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const createObjectURL = vi.fn(() => "blob:pdf-preview");
const revokeObjectURL = vi.fn();
const pdf = {
  blob: new Blob(["%PDF-1.7"], { type: "application/pdf" }),
  fileName: "页面示例.pdf",
};

function renderExportModal() {
  const onClose = vi.fn();
  const view = render(
    <MantineProvider env="test">
      <ExportModal id="page-1" type="page" open onClose={onClose} />
    </MantineProvider>,
  );
  return { ...view, onClose };
}

async function startPdfPreview(layout?: string) {
  fireEvent.click(
    screen.getByRole("textbox", { name: "Select export format" }),
  );
  fireEvent.click(await screen.findByRole("option", { name: "PDF" }));
  if (layout) {
    fireEvent.click(screen.getByRole("textbox", { name: "PDF layout" }));
    fireEvent.click(await screen.findByRole("option", { name: layout }));
  }
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
}

describe("page PDF preview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL = createObjectURL;
        static revokeObjectURL = revokeObjectURL;
      },
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  it("downloads the same PDF after the preview loads", async () => {
    vi.mocked(exportPage).mockResolvedValue(pdf);
    const { onClose } = renderExportModal();

    await startPdfPreview();

    const preview = await screen.findByTitle("PDF preview");
    expect(exportPage).toHaveBeenCalledWith(
      expect.objectContaining({ format: "pdf", pdfLayout: "a4" }),
      expect.any(AbortSignal),
    );
    const download = screen.getByRole<HTMLButtonElement>("button", {
      name: "Download PDF",
    });
    expect(createObjectURL).toHaveBeenCalledWith(pdf.blob);
    expect(download.disabled).toBe(true);
    expect(saveAs).not.toHaveBeenCalled();

    fireEvent.load(preview);
    fireEvent.click(download);

    expect(saveAs).toHaveBeenCalledOnce();
    expect(saveAs).toHaveBeenCalledWith(pdf.blob, pdf.fileName);
    expect(exportPage).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:pdf-preview"),
    );
  });

  it("cancels a pending preview when the modal closes", async () => {
    let resolveExport: (file: typeof pdf) => void;
    vi.mocked(exportPage).mockReturnValue(
      new Promise((resolve) => {
        resolveExport = resolve;
      }),
    );
    const { onClose } = renderExportModal();

    await startPdfPreview("Continuous long page");
    expect(exportPage).toHaveBeenCalledWith(
      expect.objectContaining({ format: "pdf", pdfLayout: "continuous" }),
      expect.any(AbortSignal),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(vi.mocked(exportPage).mock.calls[0][1].aborted).toBe(true);
    expect(onClose).toHaveBeenCalledOnce();
    await act(async () => resolveExport(pdf));
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(saveAs).not.toHaveBeenCalled();
  });

  it("downloads an editable Word export from the format selector", async () => {
    const word = {
      blob: new Blob(["word document"], {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
      fileName: "页面示例.docx",
    };
    vi.mocked(exportPage).mockResolvedValue(word);
    renderExportModal();

    fireEvent.click(
      screen.getByRole("textbox", { name: "Select export format" }),
    );
    fireEvent.click(
      await screen.findByRole("option", { name: "Word (.docx)" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Export" }));

    await waitFor(() =>
      expect(saveAs).toHaveBeenCalledWith(word.blob, word.fileName),
    );
    expect(exportPage).toHaveBeenCalledWith(
      expect.objectContaining({ format: "docx" }),
      expect.any(AbortSignal),
    );
    expect(createObjectURL).not.toHaveBeenCalled();
  });
});
