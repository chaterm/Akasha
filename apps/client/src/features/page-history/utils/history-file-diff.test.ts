import { getSchema } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import {
  Attachment,
  createHistoryDiff,
  Details,
  DetailsContent,
  DetailsSummary,
  FileList,
} from "@docmost/editor-ext";
import { expect, it } from "vitest";

const schema = getSchema([
  StarterKit,
  Attachment,
  FileList,
  Details,
  DetailsContent,
  DetailsSummary,
]);

function documentWithFiles(ids: string[], collapsed = false) {
  const list = {
    type: "fileList",
    content: ids.map((attachmentId) => ({
      type: "attachment",
      attrs: { attachmentId, name: attachmentId + ".pdf" },
    })),
  };
  const details = {
    type: "details",
    content: [
      { type: "detailsSummary", content: [{ type: "text", text: "Files" }] },
      { type: "detailsContent", content: [list] },
    ],
  };
  return { type: "doc", content: [collapsed ? details : list] };
}

it("tracks changed files inside a moved list in both directions", () => {
  const before = documentWithFiles(["a", "b", "c"]);
  const after = documentWithFiles(["b", "c", "d", "e"], true);
  const forward = createHistoryDiff(schema, before, after);
  const reverse = createHistoryDiff(schema, after, before);
  const removedFiles = (diff: typeof forward) =>
    diff.changes.flatMap((change) =>
      (change.deletedSpecialNodes ?? []).map(
        ({ nodeJSON }) => schema.nodeFromJSON(nodeJSON).attrs.attachmentId,
      ),
    );
  expect(removedFiles(forward)).toEqual(["a"]);
  expect(removedFiles(reverse)).toEqual(["d", "e"]);
  const target = schema.nodeFromJSON(after);
  const addedFiles = forward.changes.flatMap((change) =>
    (change.addedSpecialNodes ?? []).map(
      ({ pos }) => target.nodeAt(pos)?.attrs.attachmentId,
    ),
  );
  expect(addedFiles).toEqual(["d", "e"]);
  expect(forward.deletedCount).toBe(1);
  expect(forward.addedCount).toBe(3); // Two rows and the details summary
  expect(reverse.deletedCount).toBe(3);
  expect(reverse.addedCount).toBe(1);
  expect(reverse.changes.map((c) => c.deletedText)).toContain("Files");
});

it("keeps the text and each file when a whole section disappears", () => {
  const before = documentWithFiles(["a", "b"], true);
  const after = { type: "doc", content: [{ type: "paragraph" }] };
  const diff = createHistoryDiff(schema, before, after);
  expect(diff.deletedCount).toBe(3);
  expect(diff.changes.map((c) => c.deletedText)).toContain("Files");
  expect(diff.changes.flatMap((c) => c.deletedSpecialNodes ?? [])).toHaveLength(
    2,
  );
  expect(createHistoryDiff(schema, after, before).addedCount).toBe(3);
});

it("does not mark a reordered list as new files", () => {
  const before = documentWithFiles(["a", "b", "c"]);
  const after = documentWithFiles(["c", "b", "a"]);
  expect(createHistoryDiff(schema, before, after)).toMatchObject({
    addedCount: 0,
    deletedCount: 0,
  });
});
