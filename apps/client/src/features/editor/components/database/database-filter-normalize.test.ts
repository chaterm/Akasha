import { describe, expect, it } from "vitest";
import {
  matchDatabaseFilter,
  normalizeDatabaseFilter,
  type DatabaseColumn,
} from "@docmost/editor-ext";

const column: DatabaseColumn = { id: "c1", name: "Name", type: "text" };
const row = (value: string) => ({ id: "r1", values: { c1: value } });

const filter = (op: string) => ({
  type: "group",
  mode: "and",
  conditions: [{ type: "condition", columnId: "c1", op, value: "ab" }],
});

describe("normalizeDatabaseFilter legacy text operators", () => {
  it("keeps startsWith and endsWith conditions", () => {
    const startsWith = normalizeDatabaseFilter(filter("startsWith"), [column]);
    expect(startsWith.conditions).toHaveLength(1);
    expect(startsWith.conditions[0]).toMatchObject({
      op: "startsWith",
      value: "ab",
    });
    expect(matchDatabaseFilter(startsWith, [column], row("abc"))).toBe(true);
    expect(matchDatabaseFilter(startsWith, [column], row("zab"))).toBe(false);

    const endsWith = normalizeDatabaseFilter(filter("endsWith"), [column]);
    expect(endsWith.conditions).toHaveLength(1);
    expect(matchDatabaseFilter(endsWith, [column], row("zab"))).toBe(true);
    expect(matchDatabaseFilter(endsWith, [column], row("abz"))).toBe(false);
  });

  it("drops legacy operators on non-text columns", () => {
    const numberColumn: DatabaseColumn = {
      id: "c1",
      name: "Count",
      type: "number",
    };
    const normalized = normalizeDatabaseFilter(filter("startsWith"), [
      numberColumn,
    ]);
    expect(normalized.conditions).toHaveLength(0);
  });
});
