import { expect, it } from "vitest";
import { flattenVisible } from "./flatten-visible";

const tree = [
  {
    id: "root",
    children: [{ id: "branch", children: [{ id: "leaf" }] }, { id: "sibling" }],
  },
];

function ids(openIds: string[]) {
  return flattenVisible(tree, new Set(openIds)).map(({ node }) => node.id);
}

it("hides descendants of a collapsed ancestor and preserves expanded tree order", () => {
  expect(ids(["branch"])).toEqual(["root"]);
  expect(ids(["root"])).toEqual(["root", "branch", "sibling"]);
  expect(ids(["root", "branch"])).toEqual([
    "root",
    "branch",
    "leaf",
    "sibling",
  ]);
});
