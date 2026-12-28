import { afterEach, describe, expect, it, vi } from "vitest";
import { getSchema, type JSONContent } from "@tiptap/core";
import { EditorState, NodeSelection, TextSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { TaskList } from "@tiptap/extension-list";
import { Youtube } from "@tiptap/extension-youtube";
import {
  Attachment,
  Callout,
  Column,
  Columns,
  CustomTable,
  Database,
  DatabaseCell,
  DatabaseRow,
  Details,
  DetailsContent,
  DetailsSummary,
  Drawio,
  Embed,
  Excalidraw,
  FileList,
  ListItem,
  MathBlock,
  PageBreak,
  Panel,
  Subpages,
  TableCell,
  TableHeader,
  TableRow,
  TaskItem,
  TiptapAudio,
  TiptapImage,
  TiptapPdf,
  TiptapVideo,
  Toc,
  TransclusionReference,
  TransclusionSource,
} from "@docmost/editor-ext";

const workspace = vi.hoisted(() => ({ generative: false }));

vi.mock("@/features/editor/utils/is-generative-ai-enabled", () => ({
  isGenerativeAiEnabled: () => workspace.generative,
}));

import { findSlashMenuItem, getSuggestionItems } from "./menu-items";
import { isBlockShortcutAllowed } from "@/features/editor/utils/block-targets";
import type { CommandProps } from "./types";

const titles = (query: string, excludeItems?: Set<string>) =>
  Object.values(getSuggestionItems({ query, excludeItems }))
    .flat()
    .map((item) => item.title);

describe("slash menu shortcuts", () => {
  afterEach(() => {
    workspace.generative = false;
  });

  it("gives every command a unique shortcut", () => {
    const items = Object.values(getSuggestionItems({ query: "" })).flat();
    const shortcuts = items.map((item) => item.shortcut);
    expect(shortcuts.every((s) => /^[a-z0-9]+$/.test(s))).toBe(true);
    expect(new Set(shortcuts).size).toBe(shortcuts.length);
  });

  it("ranks an exact shortcut match first", () => {
    expect(titles("h2")[0]).toBe("Heading 2");
    expect(titles("ul")[0]).toBe("Bullet list");
    expect(titles("col3")[0]).toBe("3 Columns");
  });

  it("ranks shortcut prefixes ahead of title matches", () => {
    expect(titles("math").slice(0, 2)).toEqual(["Math inline", "Math block"]);
  });

  it("shows Ask AI only when generative AI is enabled", () => {
    expect(titles("ai")).not.toContain("Ask AI");
    workspace.generative = true;
    expect(titles("ai")[0]).toBe("Ask AI");
    expect(titles("ai", new Set(["Ask AI"]))).not.toContain("Ask AI");
  });

  it("lists Ask AI first in the basic group when enabled", () => {
    expect(titles("")[0]).toBe("Text");
    workspace.generative = true;
    expect(titles("").slice(0, 2)).toEqual(["Ask AI", "Text"]);
  });

  it("looks commands up by shortcut", () => {
    expect(findSlashMenuItem("table")?.title).toBe("Table");
    expect(findSlashMenuItem("missing")).toBeUndefined();
  });
});

const schema = getSchema([
  StarterKit.configure({ listItem: false, trailingNode: false }),
  ListItem,
  TaskList,
  TaskItem.configure({ nested: true }),
  CustomTable,
  TableRow,
  TableCell,
  TableHeader,
  Details,
  DetailsSummary,
  DetailsContent,
  Callout,
  Panel,
  Columns,
  Column,
  Toc,
  FileList,
  Database,
  DatabaseRow,
  DatabaseCell,
  Subpages,
  TransclusionReference,
  TransclusionSource,
  Embed,
  Drawio,
  Excalidraw,
  MathBlock,
  PageBreak,
  Attachment,
  TiptapImage,
  TiptapVideo,
  TiptapAudio,
  TiptapPdf,
  Youtube,
]);

const paragraph = (text: string): JSONContent => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});

const contextEditor = (content: JSONContent[], text: string) => {
  const doc = schema.nodeFromJSON({ type: "doc", content });
  let pos = 0;
  doc.descendants((node, nodePos) => {
    if (node.isText && node.text === text) pos = nodePos + 1;
  });
  const state = EditorState.create({
    schema,
    doc,
    selection: TextSelection.create(doc, pos),
  });
  return { state } as unknown as NonNullable<CommandProps["editor"]>;
};

const contextTitles = (
  editor: NonNullable<CommandProps["editor"]>,
  query = "",
) =>
  Object.values(getSuggestionItems({ query, editor }))
    .flat()
    .map((item) => item.title);

describe("slash menu block context", () => {
  it("shows every block command in a plain document", () => {
    const editor = contextEditor([paragraph("target")], "target");
    expect(contextTitles(editor)).toEqual(titles(""));
  });

  it("drops blocks the table cell schema rejects", () => {
    const editor = contextEditor(
      [
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [{ type: "tableCell", content: [paragraph("target")] }],
            },
          ],
        },
      ],
      "target",
    );
    const visible = contextTitles(editor);

    expect(visible).toEqual(
      expect.arrayContaining([
        "Text",
        "Heading 1",
        "Quote",
        "Code",
        "Callout",
        "Panel",
        "Image",
        "Math block",
        "Table",
        "Toggle block",
      ]),
    );

    const hidden = [
      "Divider",
      "Page break",
      "File list",
      "Draw.io (diagrams.net)",
      "Excalidraw (Whiteboard)",
      "Synced block",
      "2 Columns",
      "Iframe embed",
      "Table of contents",
      "Database",
    ];
    expect(visible.filter((title) => hidden.includes(title))).toEqual([]);
  });

  it("drops blocks the synced block schema rejects", () => {
    const editor = contextEditor(
      [{ type: "transclusionSource", content: [paragraph("target")] }],
      "target",
    );
    const visible = contextTitles(editor);

    expect(visible).toEqual(
      expect.arrayContaining([
        "Text",
        "Heading 1",
        "Divider",
        "Image",
        "Table",
        "Callout",
        "Panel",
        "Toggle block",
        "2 Columns",
        "Iframe embed",
      ]),
    );

    const hidden = [
      "Page break",
      "File list",
      "Synced block",
      "Table of contents",
      "Database",
    ];
    expect(visible.filter((title) => hidden.includes(title))).toEqual([]);
  });

  it("allows embeds but drops databases and nested callouts inside a callout", () => {
    const editor = contextEditor(
      [{ type: "callout", content: [paragraph("target")] }],
      "target",
    );
    const visible = contextTitles(editor);

    expect(visible).toContain("Iframe embed");
    expect(
      visible.filter((title) =>
        [
          "Callout",
          "Database",
          "Subpages (Child pages)",
          "Table of contents",
          "File list",
        ].includes(title),
      ),
    ).toEqual([]);
  });

  it("drops databases from panel, column, and toggle body", () => {
    const contexts = [
      [{ type: "panel", content: [paragraph("target")] }],
      [
        {
          type: "columns",
          content: [{ type: "column", content: [paragraph("target")] }],
        },
      ],
      [
        {
          type: "details",
          content: [
            { type: "detailsSummary" },
            { type: "detailsContent", content: [paragraph("target")] },
          ],
        },
      ],
    ];

    for (const content of contexts) {
      const editor = contextEditor(content, "target");
      expect(contextTitles(editor)).not.toContain("Database");
    }
  });

  it("limits container and table nesting to three levels", () => {
    const nestedPanel = (content: JSONContent): JSONContent => ({
      type: "panel",
      content: [content],
    });
    const panel = nestedPanel(nestedPanel(nestedPanel(paragraph("target"))));
    const panelEditor = contextEditor([panel], "target");
    expect(contextTitles(panelEditor)).not.toContain("Panel");

    const nestedTable = (content: JSONContent): JSONContent => ({
      type: "table",
      content: [
        {
          type: "tableRow",
          content: [{ type: "tableCell", content: [content] }],
        },
      ],
    });
    const table = nestedTable(nestedTable(nestedTable(paragraph("target"))));
    const tableEditor = contextEditor([table], "target");
    expect(contextTitles(tableEditor)).not.toContain("Table");
  });

  it("does not limit details nesting depth", () => {
    let content: JSONContent = paragraph("target");
    for (let index = 0; index < 5; index += 1) {
      content = {
        type: "details",
        attrs: { open: true },
        content: [
          {
            type: "detailsSummary",
            content: [{ type: "text", text: "summary" }],
          },
          { type: "detailsContent", content: [content] },
        ],
      };
    }
    const editor = contextEditor([content], "target");
    expect(contextTitles(editor)).toContain("Toggle block");
  });

  it("drops wrapping blocks inside a list item", () => {
    const editor = contextEditor(
      [
        {
          type: "bulletList",
          content: [{ type: "listItem", content: [paragraph("target")] }],
        },
      ],
      "target",
    );
    const visible = contextTitles(editor);

    expect(visible).toEqual(
      expect.arrayContaining([
        "Text",
        "Heading 1",
        "Bullet list",
        "Code",
        "Image",
        "Table",
        "Math block",
      ]),
    );

    const hidden = ["Quote", "Toggle block", "Callout", "Panel"];
    expect(visible.filter((title) => hidden.includes(title))).toEqual([]);
  });

  it("keeps only inline commands inside a toggle summary", () => {
    const editor = contextEditor(
      [
        {
          type: "details",
          attrs: { open: true },
          content: [
            {
              type: "detailsSummary",
              content: [{ type: "text", text: "target" }],
            },
            { type: "detailsContent", content: [paragraph("body")] },
          ],
        },
      ],
      "target",
    );

    expect(contextTitles(editor)).toEqual([
      "Math inline",
      "Date",
      "Status",
      "Emoji",
    ]);
  });

  it("shows block commands allowed by a toggle body", () => {
    const editor = contextEditor(
      [
        {
          type: "details",
          attrs: { open: true },
          content: [
            {
              type: "detailsSummary",
              content: [{ type: "text", text: "summary" }],
            },
            { type: "detailsContent", content: [paragraph("target")] },
          ],
        },
      ],
      "target",
    );

    const visible = contextTitles(editor);
    const hidden = ["Database"];
    expect(visible.filter((title) => hidden.includes(title))).toEqual([]);
    expect(visible).toContain("Subpages (Child pages)");
    expect(visible).toContain("Table of contents");
    expect(visible).toContain("File list");
    expect(visible).toEqual(
      titles("").filter((title) => !hidden.includes(title)),
    );
  });

  it("applies the same context judgment to toolbar shortcuts", () => {
    const calloutEditor = contextEditor(
      [{ type: "callout", content: [paragraph("target")] }],
      "target",
    );
    expect(isBlockShortcutAllowed(calloutEditor, "database")).toBe(false);
    expect(isBlockShortcutAllowed(calloutEditor, "iframe")).toBe(true);
    expect(isBlockShortcutAllowed(calloutEditor, "subpages")).toBe(false);
    expect(isBlockShortcutAllowed(calloutEditor, "toc")).toBe(false);
    expect(isBlockShortcutAllowed(calloutEditor, "files")).toBe(false);
    expect(isBlockShortcutAllowed(calloutEditor, "break")).toBe(true);
    expect(isBlockShortcutAllowed(calloutEditor, "callout")).toBe(false);

    const tableEditor = contextEditor(
      [
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [{ type: "tableCell", content: [paragraph("target")] }],
            },
          ],
        },
      ],
      "target",
    );
    expect(isBlockShortcutAllowed(tableEditor, "break")).toBe(false);
    expect(isBlockShortcutAllowed(tableEditor, "database")).toBe(false);
    expect(isBlockShortcutAllowed(tableEditor, "callout")).toBe(true);
  });

  it("allows page-level blocks in a toggle body but not in other containers", () => {
    const toggleEditor = contextEditor(
      [
        {
          type: "details",
          attrs: { open: true },
          content: [
            {
              type: "detailsSummary",
              content: [{ type: "text", text: "summary" }],
            },
            { type: "detailsContent", content: [paragraph("target")] },
          ],
        },
      ],
      "target",
    );
    expect(isBlockShortcutAllowed(toggleEditor, "subpages")).toBe(true);
    expect(isBlockShortcutAllowed(toggleEditor, "toc")).toBe(true);
    expect(isBlockShortcutAllowed(toggleEditor, "files")).toBe(true);
    expect(isBlockShortcutAllowed(toggleEditor, "database")).toBe(false);

    const panelEditor = contextEditor(
      [{ type: "panel", content: [paragraph("target")] }],
      "target",
    );
    expect(isBlockShortcutAllowed(panelEditor, "subpages")).toBe(false);
    expect(isBlockShortcutAllowed(panelEditor, "toc")).toBe(false);
    expect(isBlockShortcutAllowed(panelEditor, "files")).toBe(false);
  });

  it("checks container context for block node selections", () => {
    const doc = schema.nodeFromJSON({
      type: "doc",
      content: [
        {
          type: "callout",
          content: [
            { type: "image", attrs: { attachmentId: "att-1", src: "" } },
          ],
        },
      ],
    });
    let imagePos = 0;
    doc.descendants((node, pos) => {
      if (node.type.name === "image") imagePos = pos;
    });
    const editor = {
      state: EditorState.create({
        schema,
        doc,
        selection: NodeSelection.create(doc, imagePos),
      }),
    } as unknown as NonNullable<CommandProps["editor"]>;

    expect(isBlockShortcutAllowed(editor, "database")).toBe(false);
    expect(isBlockShortcutAllowed(editor, "subpages")).toBe(false);
    expect(isBlockShortcutAllowed(editor, "callout")).toBe(false);
    expect(isBlockShortcutAllowed(editor, "iframe")).toBe(true);
  });
});
