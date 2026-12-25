import { beforeAll, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { createStore, Provider } from "jotai";
import { diffStateAtom } from "../atoms/history-atoms";

vi.mock("@/main", () => ({
  queryClient: {
    getQueryData() {},
    setQueryData() {},
    invalidateQueries() {},
    fetchQuery() {},
    prefetchQuery() {},
  },
}));

const doc = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

const readyDiff = (fromHistoryId: string, toHistoryId: string) => ({
  status: "ready" as const,
  fromHistoryId,
  toHistoryId,
  algorithmVersion: "v",
  schemaVersion: "v",
  changes: [
    {
      fromA: 1,
      toA: 1,
      fromB: 1,
      toB: 4,
      deletedText: "",
      addedSpecialNode: null,
      deletedSpecialNode: null,
    },
  ],
  addedCount: 1,
  deletedCount: 0,
});

describe("HistoryEditor", () => {
  beforeAll(() => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    (globalThis as any).WebGL2RenderingContext = class {};
    (globalThis as any).WebGLRenderingContext = class {};
  });

  it("keeps deleted files visible with icons and separate navigation indices", async () => {
    const { HistoryEditor } = await import("./history-editor");
    const attachments = ["one.pdf", "two.xlsx"].map((name) => ({
      nodeJSON: {
        type: "attachment",
        attrs: { name, modifiedAt: "2025-03-01" },
      },
    }));
    const diff = readyDiff("old", "new");
    const { container, rerender } = render(
      <Provider>
        <MantineProvider>
          <HistoryEditor
            title="History"
            content={doc("Still here")}
            prevHistoryId="old"
            isPreviousLoading={false}
            isPreviousError={false}
            persistedDiff={{
              ...diff,
              addedCount: 0,
              deletedCount: 2,
              changes: [
                {
                  fromA: 0,
                  toA: 4,
                  fromB: 0,
                  toB: 0,
                  deletedText: "",
                  addedSpecialNode: null,
                  deletedSpecialNode: attachments[0],
                  deletedSpecialNodes: attachments,
                },
              ],
            }}
          />
        </MantineProvider>
      </Provider>,
    );
    await waitFor(() => {
      const rows = container.querySelectorAll(".history-diff-node-deleted");
      expect(rows).toHaveLength(2);
      expect(
        Array.from(rows, (row) => row.getAttribute("data-diff-index")),
      ).toEqual(["1", "2"]);
      expect(rows[0].querySelector("svg")).toBeTruthy();
      expect(rows[1].querySelector("svg")).toBeTruthy();
      expect(rows[0].textContent).toContain("one.pdf");
      expect(rows[1].textContent).toContain("two.xlsx");
      expect(rows[0].querySelector("time")?.textContent).toBe("2025-03-01");
      expect(container.textContent).toContain("Still here");
    });
    rerender(
      <Provider>
        <MantineProvider>
          <HistoryEditor
            title="History"
            content={doc("Back to browsing")}
            isPreviousLoading={false}
            isPreviousError={false}
          />
        </MantineProvider>
      </Provider>,
    );
    await waitFor(() => {
      expect(container.textContent).toContain("Back to browsing");
      expect(container.querySelector("[data-diff-index]")).toBeNull();
    });
  }, 180000);

  it("renders both directions of a file replacement without highlighting the unchanged file", async () => {
    const { HistoryEditor } = await import("./history-editor");
    const { createHistoryDiff } = await import("@docmost/editor-ext");
    const { Schema } = await import("@tiptap/pm/model");
    class InlineWorker {
      onmessage: (event: { data: unknown }) => void;
      postMessage({ schemaSpec, previousContent, content }) {
        const result = createHistoryDiff(
          new Schema(schemaSpec),
          previousContent,
          content,
        );
        queueMicrotask(() =>
          this.onmessage?.({ data: { type: "result", ...result } }),
        );
      }
      terminate() {}
    }
    vi.stubGlobal("Worker", InlineWorker);
    const list = (file: string) => ({
      type: "doc",
      content: [
        {
          type: "fileList",
          content: ["unchanged.txt", file].map((name) => ({
            type: "attachment",
            attrs: { name, attachmentId: name, url: "/api/files/" + name },
          })),
        },
      ],
    });
    const tree = (before: string, after: string) => (
      <Provider>
        <MantineProvider>
          <HistoryEditor
            title="Files"
            content={list(after)}
            previousContent={list(before)}
            prevHistoryId={before}
            isPreviousLoading={false}
            isPreviousError={false}
          />
        </MantineProvider>
      </Provider>
    );
    try {
      const { container, rerender } = render(tree("old.pdf", "new.xlsx"));
      const checkFiles = (before: string, after: string) =>
        waitFor(
          () => {
            const removed = container.querySelector(
              ".history-diff-node-deleted",
            );
            const added = container.querySelector(".history-diff-node-added");
            expect(removed?.textContent).toContain(before);
            expect(removed?.querySelector("svg")).toBeTruthy();
            expect(added?.textContent).toContain(after);
            expect(added?.querySelector("svg")).toBeTruthy();
            expect(
              container.querySelectorAll("[data-diff-index]"),
            ).toHaveLength(2);
            expect(container.textContent).toContain("unchanged.txt");
          },
          { timeout: 2000 },
        );
      await checkFiles("old.pdf", "new.xlsx");
      rerender(tree("new.xlsx", "old.pdf"));
      await checkFiles("new.xlsx", "old.pdf");
    } finally {
      vi.unstubAllGlobals();
    }
  }, 180000);

  it("keeps the document available if a deleted node uses an unsupported schema", async () => {
    const { HistoryEditor } = await import("./history-editor");
    const store = createStore();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { container } = render(
        <Provider store={store}>
          <MantineProvider>
            <HistoryEditor
              title="History"
              content={doc("Visible document")}
              prevHistoryId="old"
              isPreviousLoading={false}
              isPreviousError={false}
              persistedDiff={{
                ...readyDiff("old", "new"),
                addedCount: 0,
                deletedCount: 1,
                changes: [
                  {
                    fromA: 0,
                    toA: 1,
                    fromB: 0,
                    toB: 0,
                    deletedText: "",
                    addedSpecialNode: null,
                    deletedSpecialNode: { nodeJSON: { type: "obsoleteNode" } },
                  },
                ],
              }}
            />
          </MantineProvider>
        </Provider>,
      );
      await waitFor(() => expect(store.get(diffStateAtom)).toBe("error"));
      expect(container.textContent).toContain("Visible document");
    } finally {
      log.mockRestore();
    }
  }, 180000);

  it("keeps highlights when switching between versions with cached diffs", async () => {
    const { HistoryEditor } = await import("./history-editor");

    const props = (id: string, prevId: string, text: string) => ({
      title: "T",
      content: doc(text),
      prevHistoryId: prevId,
      persistedDiff: readyDiff(prevId, id) as any,
      isDiffLoading: false,
      isPreviousLoading: false,
      isPreviousError: false,
    });

    const tree = (p: ReturnType<typeof props>) => (
      <Provider>
        <MantineProvider>
          <HistoryEditor {...p} />
        </MantineProvider>
      </Provider>
    );

    const { container, rerender } = render(tree(props("v3", "v2", "abc one")));
    await waitFor(() =>
      expect(container.querySelector(".history-diff-added")).toBeTruthy(),
    );

    rerender(tree(props("v2", "v1", "xyz two")));
    await waitFor(() => {
      const added = container.querySelector(".history-diff-added");
      expect(added?.textContent).toBe("xyz");
    });

    rerender(
      tree({
        ...props("v2", "v1", "xyz two"),
        title: "Weekly report",
        previousTitle: "Daily report",
      } as any),
    );
    await waitFor(() => {
      const heading = container.querySelector("h1");
      expect(heading?.querySelector(".history-diff-deleted")?.textContent).toBe(
        "Daily",
      );
      expect(heading?.querySelector(".history-diff-added")?.textContent).toBe(
        "Weekly",
      );
      expect(
        heading
          ?.querySelector(".history-diff-deleted")
          ?.getAttribute("data-diff-index"),
      ).toBe("1");
      const bodyAdded = container.querySelector(
        ".ProseMirror .history-diff-added",
      );
      expect(bodyAdded?.getAttribute("data-diff-index")).toBe("3");
    });
  }, 180000);
});
