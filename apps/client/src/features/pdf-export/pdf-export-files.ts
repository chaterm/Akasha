export interface PdfExportPage {
  path: string;
  load: () => Promise<Blob>;
}

export async function getPdfExportPages(
  file: { blob: Blob; fileName: string },
  rootPageId: string,
): Promise<PdfExportPage[]> {
  if (file.blob.type === "application/pdf") {
    return [{ path: file.fileName, load: async () => file.blob }];
  }

  if (file.blob.type !== "application/zip") {
    throw new Error("Unexpected PDF export response");
  }

  const { default: JSZip } = await import("jszip");
  const archive = await JSZip.loadAsync(await file.blob.arrayBuffer());
  const metadataFile = archive.file("akasha-metadata.json");
  if (!metadataFile) throw new Error("Missing page export metadata");

  const metadata: { pages: Record<string, { pageId: string }> } = JSON.parse(
    await metadataFile.async("string"),
  );
  const filesByPath = new Map(
    Object.values(archive.files).map((entry) => [
      entry.unsafeOriginalName ?? entry.name,
      entry,
    ]),
  );

  const pages: PdfExportPage[] = [];
  for (const [encodedPath, page] of Object.entries(metadata.pages)) {
    const path = decodeURIComponent(encodedPath);
    const entry = filesByPath.get(path);
    if (!entry || entry.dir || !path.endsWith(".pdf")) continue;

    const pdfPage = {
      path,
      load: async () =>
        new Blob([await entry.async("arraybuffer")], {
          type: "application/pdf",
        }),
    };
    if (page.pageId === rootPageId) pages.unshift(pdfPage);
    else pages.push(pdfPage);
  }

  if (!pages.length) throw new Error("No pages found in PDF export");
  return pages;
}
