import { describe, expect, it } from "vitest";
import { getPdfDisplayName } from "./pdf-view";

describe("getPdfDisplayName", () => {
  it("prefers the stored name", () => {
    expect(getPdfDisplayName("手册.pdf", "/api/files/1/other.pdf")).toBe(
      "手册.pdf",
    );
  });

  it("falls back to the file name in the src", () => {
    expect(
      getPdfDisplayName(
        null,
        "/api/files/01a25a38/附件二：供应商廉洁协议-V1.pdf",
      ),
    ).toBe("附件二：供应商廉洁协议-V1.pdf");
  });

  it("decodes encoded names and drops the query string", () => {
    expect(
      getPdfDisplayName(
        "",
        "/api/files/1/%E9%99%84%E4%BB%B6%E4%B8%80.pdf?v=2",
      ),
    ).toBe("附件一.pdf");
  });

  it("keeps malformed encodings as they are", () => {
    expect(getPdfDisplayName(undefined, "/api/files/1/bad%E9.pdf")).toBe(
      "bad%E9.pdf",
    );
  });
});
