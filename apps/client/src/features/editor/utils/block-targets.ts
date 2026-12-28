import type { Editor } from "@tiptap/react";
import { useEditorState } from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import { Node as PMNode } from "@tiptap/pm/model";
import {
  exceedsNestingLimitAt,
  PAGE_LEVEL_BLOCK_PARENT_TYPES,
  PAGE_LEVEL_NODE_TYPES,
} from "@docmost/editor-ext";

export type BlockTarget = {
  nodeType: string;
  placement: "sibling" | "replace";
};

export const BLOCK_TARGETS: Record<string, BlockTarget> = {
  text: { nodeType: "paragraph", placement: "sibling" },
  todo: { nodeType: "taskList", placement: "sibling" },
  h1: { nodeType: "heading", placement: "sibling" },
  h2: { nodeType: "heading", placement: "sibling" },
  h3: { nodeType: "heading", placement: "sibling" },
  ul: { nodeType: "bulletList", placement: "sibling" },
  ol: { nodeType: "orderedList", placement: "sibling" },
  code: { nodeType: "codeBlock", placement: "sibling" },
  hr: { nodeType: "horizontalRule", placement: "sibling" },
  break: { nodeType: "pageBreak", placement: "sibling" },
  image: { nodeType: "image", placement: "sibling" },
  video: { nodeType: "video", placement: "sibling" },
  audio: { nodeType: "audio", placement: "sibling" },
  pdf: { nodeType: "pdf", placement: "sibling" },
  file: { nodeType: "attachment", placement: "sibling" },
  files: { nodeType: "fileList", placement: "sibling" },
  table: { nodeType: "table", placement: "sibling" },
  quote: { nodeType: "blockquote", placement: "replace" },
  toggle: { nodeType: "details", placement: "replace" },
  callout: { nodeType: "callout", placement: "replace" },
  mathblock: { nodeType: "mathBlock", placement: "sibling" },
  mermaid: { nodeType: "codeBlock", placement: "sibling" },
  drawio: { nodeType: "drawio", placement: "sibling" },
  excalidraw: { nodeType: "excalidraw", placement: "sibling" },
  subpages: { nodeType: "subpages", placement: "sibling" },
  sync: { nodeType: "transclusionSource", placement: "sibling" },
  col2: { nodeType: "columns", placement: "sibling" },
  col3: { nodeType: "columns", placement: "sibling" },
  col4: { nodeType: "columns", placement: "sibling" },
  col5: { nodeType: "columns", placement: "sibling" },
  iframe: { nodeType: "embed", placement: "sibling" },
  airtable: { nodeType: "embed", placement: "sibling" },
  loom: { nodeType: "embed", placement: "sibling" },
  figma: { nodeType: "embed", placement: "sibling" },
  typeform: { nodeType: "embed", placement: "sibling" },
  miro: { nodeType: "embed", placement: "sibling" },
  youtube: { nodeType: "embed", placement: "sibling" },
  vimeo: { nodeType: "embed", placement: "sibling" },
  framer: { nodeType: "embed", placement: "sibling" },
  gdrive: { nodeType: "embed", placement: "sibling" },
  gsheets: { nodeType: "embed", placement: "sibling" },
  toc: { nodeType: "toc", placement: "sibling" },
  panel: { nodeType: "panel", placement: "replace" },
  database: { nodeType: "database", placement: "sibling" },
};

type BlockContext = {
  container: PMNode;
  index: number;
  containerDepth: number;
};

function resolveBlockContext(editor: Editor): BlockContext | null {
  const { selection } = editor.state;
  const { $from } = selection;

  if (selection instanceof NodeSelection) {
    return {
      container: $from.parent,
      index: $from.index($from.depth),
      containerDepth: $from.depth,
    };
  }

  if (!$from.parent.isTextblock || $from.depth < 1) return null;
  return {
    container: $from.node($from.depth - 1),
    index: $from.index($from.depth - 1),
    containerDepth: $from.depth - 1,
  };
}

function isBlockTargetAllowed(editor: Editor, target: BlockTarget): boolean {
  const state = editor.state;
  const { $from } = state.selection;

  const nodeType = state.schema.nodes[target.nodeType];
  if (!nodeType) return true;

  if (exceedsNestingLimitAt($from, nodeType.name)) return false;

  const context = resolveBlockContext(editor);
  if (!context) return true;

  if (PAGE_LEVEL_NODE_TYPES.has(target.nodeType)) {
    const containerName = context.container.type.name;
    const atPageRoot = context.containerDepth === 0 && containerName === "doc";
    const inToggleBody = containerName === "detailsContent";
    if (!atPageRoot && !inToggleBody) return false;
  }
  if (
    target.nodeType === "callout" &&
    context.container.type.name === "callout"
  ) {
    return false;
  }

  return target.placement === "replace"
    ? context.container.canReplaceWith(
        context.index,
        context.index + 1,
        nodeType,
      )
    : context.container.canReplaceWith(
        context.index + 1,
        context.index + 1,
        nodeType,
      );
}

export function isBlockShortcutAllowed(
  editor: Editor | null | undefined,
  shortcut: string,
): boolean {
  if (!editor) return true;
  const target = BLOCK_TARGETS[shortcut];
  return !target || isBlockTargetAllowed(editor, target);
}

export function useBlockShortcutAvailability(
  editor: Editor,
  shortcuts: readonly string[],
): Record<string, boolean> {
  return useEditorState({
    editor,
    selector: (ctx) => {
      const availability: Record<string, boolean> = {};
      for (const shortcut of shortcuts) {
        availability[shortcut] = isBlockShortcutAllowed(ctx.editor, shortcut);
      }
      return availability;
    },
  });
}
