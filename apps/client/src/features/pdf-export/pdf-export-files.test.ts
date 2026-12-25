// @vitest-environment node
import JSZip from "jszip";
import { expect, it } from "vitest";
import { getPdfExportPages } from "./pdf-export-files";

it("previews generated pages in a ZIP with the requested page first", async () => {
  const zip = new JSZip();
  zip.file("主页面.pdf", "%PDF-1.7");
  zip.file("主页面/子页面.pdf", "%PDF-1.7 child");
  zip.file("主页面/files/example/附件.pdf", "%PDF-1.7 attachment");
  zip.file(
    "akasha-metadata.json",
    JSON.stringify({
      pages: {
        [encodeURIComponent("主页面/子页面.pdf")]: { pageId: "child" },
        [encodeURIComponent("主页面.pdf")]: { pageId: "root" },
      },
    }),
  );
  const archive = await zip.generateAsync({ type: "arraybuffer" });
  const blob = new Blob([archive], {
    type: "application/zip",
  });

  const pages = await getPdfExportPages(
    { blob, fileName: "主页面.zip" },
    "root",
  );

  expect(pages.map((page) => page.path)).toEqual([
    "主页面.pdf",
    "主页面/子页面.pdf",
  ]);
  expect(await pages[1].load()).toMatchObject({
    type: "application/pdf",
    size: 14,
  });
});
