import { describe, expect, it } from "vitest";
import {
  assignBaseRole,
  assignTargetRole,
  canAssignBase,
  canAssignTarget,
  canSetAsBase,
  canSetAsTarget,
  isReverseComparison,
  swapCompareSelection,
  toggleCompareSelection,
} from "./compare-roles";

const orderedIds = ["current", "v13", "v12", "v11"];

describe("compare roles", () => {
  it("allows any version to be the baseline", () => {
    expect(canSetAsBase(orderedIds, "current")).toBe(true);
    expect(canSetAsBase(orderedIds, "v11")).toBe(true);
    expect(canSetAsBase(orderedIds, "missing")).toBe(false);
    expect(assignBaseRole({ baseId: "", targetId: "v13" }, "current", orderedIds)).toEqual({
      baseId: "current",
      targetId: "v13",
    });
    expect(assignBaseRole({ baseId: "", targetId: "v13" }, "v12", orderedIds)).toEqual({
      baseId: "v12",
      targetId: "v13",
    });
    expect(assignBaseRole({ baseId: "", targetId: "v13" }, "v13", orderedIds)).toBeNull();
  });

  it("allows any other version to be the comparison target", () => {
    expect(canSetAsTarget(orderedIds, "", "current")).toBe(true);
    expect(canSetAsTarget(orderedIds, "current", "v13")).toBe(true);
    expect(canSetAsTarget(orderedIds, "v12", "v13")).toBe(true);
    expect(canSetAsTarget(orderedIds, "v13", "v13")).toBe(false);
    expect(canSetAsTarget(orderedIds, "v13", "missing")).toBe(false);
    expect(assignTargetRole({ baseId: "v13", targetId: "" }, "v12", orderedIds)).toEqual({
      baseId: "v13",
      targetId: "v12",
    });
    expect(assignTargetRole({ baseId: "v12", targetId: "" }, "v13", orderedIds)).toEqual({
      baseId: "v12",
      targetId: "v13",
    });
    expect(assignTargetRole({ baseId: "v12", targetId: "" }, "v12", orderedIds)).toBeNull();
  });

  it("enables role assignment unless the version holds the other role", () => {
    const selection = { baseId: "v13", targetId: "v12" };
    expect(canAssignBase(selection, "v13", orderedIds)).toBe(true);
    expect(canAssignBase(selection, "current", orderedIds)).toBe(true);
    expect(canAssignBase(selection, "v12", orderedIds)).toBe(false);
    expect(canAssignTarget(selection, "v12", orderedIds)).toBe(true);
    expect(canAssignTarget(selection, "v11", orderedIds)).toBe(true);
    expect(canAssignTarget(selection, "v13", orderedIds)).toBe(false);
  });

  it("fills base first and target second when toggling versions", () => {
    expect(toggleCompareSelection({ baseId: "", targetId: "" }, "v12", orderedIds)).toEqual({
      baseId: "v12",
      targetId: "",
    });
    expect(toggleCompareSelection({ baseId: "v12", targetId: "" }, "v11", orderedIds)).toEqual({
      baseId: "v12",
      targetId: "v11",
    });
    expect(toggleCompareSelection({ baseId: "v12", targetId: "" }, "current", orderedIds)).toEqual({
      baseId: "v12",
      targetId: "current",
    });
    expect(toggleCompareSelection({ baseId: "v12", targetId: "v11" }, "current", orderedIds)).toEqual({
      baseId: "v12",
      targetId: "current",
    });
    expect(toggleCompareSelection({ baseId: "v12", targetId: "v11" }, "v12", orderedIds)).toEqual({
      baseId: "",
      targetId: "v11",
    });
    expect(toggleCompareSelection({ baseId: "v12", targetId: "v11" }, "missing", orderedIds)).toBeNull();
  });

  it("swaps roles and detects reverse comparison", () => {
    expect(swapCompareSelection({ baseId: "v13", targetId: "current" })).toEqual({
      baseId: "current",
      targetId: "v13",
    });
    expect(isReverseComparison(orderedIds, { baseId: "current", targetId: "v13" })).toBe(true);
    expect(isReverseComparison(orderedIds, { baseId: "v13", targetId: "current" })).toBe(false);
    expect(isReverseComparison(orderedIds, { baseId: "current", targetId: "" })).toBe(false);
  });
});
