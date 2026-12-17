import { describe, expect, it } from "vitest";
import { parseCssColor } from "./parse-color";

describe("parseCssColor", () => {
  it("accepts hex in every length", () => {
    expect(parseCssColor("#0F766E")).toBe("#0f766e");
    expect(parseCssColor("  #abc  ")).toBe("#aabbcc");
  });

  it("accepts functional rgb in legacy and modern syntax", () => {
    expect(parseCssColor("rgb(15, 118, 110)")).toBe("#0f766e");
    expect(parseCssColor("rgb(15 118 110)")).toBe("#0f766e");
  });

  it("accepts hsl", () => {
    expect(parseCssColor("hsl(180, 50%, 40%)")).toBe("#339999");
  });

  it("accepts css color keywords", () => {
    expect(parseCssColor("red")).toBe("#ff0000");
    expect(parseCssColor("rebeccapurple")).toBe("#663399");
  });

  it("accepts rgba but drops the alpha channel", () => {
    expect(parseCssColor("rgba(0, 0, 0, 0.5)")).toBe("#000000");
    expect(parseCssColor("rgba(15, 118, 110, 1)")).toBe("#0f766e");
  });

  it("rejects values that are not colors", () => {
    expect(parseCssColor("not-a-color")).toBeNull();
    expect(parseCssColor("")).toBeNull();
    expect(parseCssColor("   ")).toBeNull();
    expect(parseCssColor("#12345")).toBeNull();
  });

  it("rejects values that try to carry extra css", () => {
    expect(parseCssColor("red; position: fixed")).toBeNull();
    expect(parseCssColor("red;background:url(https://evil.test/x)")).toBeNull();
    expect(parseCssColor("}body{display:none")).toBeNull();
    expect(parseCssColor("var(--mantine-color-red-5)")).toBeNull();
  });

  it("always returns a six digit hex", () => {
    for (const input of ["red", "hsl(180, 50%, 40%)", "rgba(1, 2, 3, 0.2)"]) {
      expect(parseCssColor(input)).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});
