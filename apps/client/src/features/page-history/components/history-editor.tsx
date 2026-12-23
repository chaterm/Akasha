import "@/features/editor/styles/index.css";
import { useEffect, useMemo, useRef, useState, type ReactPortal } from "react";
import { createPortal } from "react-dom";
import { EditorContent, useEditor } from "@tiptap/react";
import { mainExtensions } from "@/features/editor/extensions/extensions";
import { Title } from "@mantine/core";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import historyClasses from "./css/history.module.css";
import { DOMSerializer, Node, Schema } from "@tiptap/pm/model";
import { useSetAtom } from "jotai";
import {
  diffCountsAtom,
  diffStateAtom,
} from "@/features/page-history/atoms/history-atoms";
import type {
  DiffChange,
  DiffWorkerResult,
  DiffWorkerError,
} from "@/features/page-history/workers/diff.worker";
import { IPageHistoryDiff } from "@/features/page-history/types/page.types";
import { computeTitleDiff } from "@/features/page-history/utils/title-diff";
import { FileListRowContent } from "@/features/editor/components/attachment/file-list-view";
import fileClasses from "@/features/editor/components/attachment/file-list.module.css";

export interface HistoryEditorProps {
  title: string;
  previousTitle?: string | null;
  content: any;
  previousContent?: any;
  prevHistoryId?: string;
  persistedDiff?: IPageHistoryDiff;
  isDiffLoading?: boolean;
  isPreviousLoading: boolean;
  isPreviousError: boolean;
}

function extractSchemaSpec(schema: Schema) {
  const nodes: Record<string, any> = {};
  schema.spec.nodes.forEach((name: string, spec: any) => {
    nodes[name] = {
      content: spec.content,
      group: spec.group,
      inline: spec.inline,
      atom: spec.atom,
      attrs: spec.attrs,
      marks: spec.marks,
      defining: spec.defining,
      isolating: spec.isolating,
      selectable: spec.selectable,
      draggable: spec.draggable,
      code: spec.code,
      whitespace: spec.whitespace,
    };
  });
  const marks: Record<string, any> = {};
  schema.spec.marks?.forEach((name: string, spec: any) => {
    marks[name] = {
      attrs: spec.attrs,
      inclusive: spec.inclusive,
      excludes: spec.excludes,
      group: spec.group,
      spanning: spec.spanning,
    };
  });
  return { nodes, marks, topNode: schema.spec.topNode };
}

function buildDecorations(
  schema: Schema,
  content: any,
  changes: DiffChange[],
  indexOffset = 0,
) {
  const newContent = Node.fromJSON(schema, content);
  const decorations: Decoration[] = [];
  const portals: ReactPortal[] = [];
  const base = DOMSerializer.fromSchema(schema);
  // Deleted rows are widgets outside Tiptap's node views. Portals keep them
  // under the same React providers as the live editor, even in a deleted table.
  const serializer = new DOMSerializer(
    {
      ...base.nodes,
      attachment(node) {
        const row = document.createElement("div");
        row.className = fileClasses.row;
        row.dataset.type = "attachment";
        portals.push(createPortal(<FileListRowContent node={node} />, row));
        return row;
      },
    },
    base.marks,
  );
  let changeIndex = indexOffset;

  for (const change of changes) {
    if (change.fromB < change.toB) {
      const addedSpecialNodes =
        change.addedSpecialNodes ??
        (change.addedSpecialNode ? [change.addedSpecialNode] : []);
      if (addedSpecialNodes.length) {
        for (const special of addedSpecialNodes) {
          changeIndex++;
          decorations.push(
            Decoration.node(special.pos, special.nodeEnd, {
              class: "history-diff-node-added",
              "data-diff-index": String(changeIndex),
            }),
          );
        }
      } else {
        changeIndex++;
        decorations.push(
          Decoration.inline(change.fromB, change.toB, {
            class: "history-diff-added",
            "data-diff-index": String(changeIndex),
          }),
        );
      }
    }

    if (change.fromA < change.toA) {
      const deletedSpecialNodes =
        change.deletedSpecialNodes ??
        (change.deletedSpecialNode ? [change.deletedSpecialNode] : []);
      if (deletedSpecialNodes.length) {
        for (const special of deletedSpecialNodes) {
          const wrapper = document.createElement("div");
          wrapper.className = "history-diff-node-deleted";
          wrapper.dataset.diffIndex = String(++changeIndex);
          // Serialize inside applyResult's try/catch so invalid cached nodes
          // fail the comparison without taking the document down.
          wrapper.appendChild(
            serializer.serializeNode(schema.nodeFromJSON(special.nodeJSON)),
          );
          decorations.push(
            Decoration.widget(change.fromB, wrapper, { side: -1 }),
          );
        }
      } else if (change.deletedText) {
        const span = document.createElement("span");
        span.className = "history-diff-deleted";
        span.dataset.diffIndex = String(++changeIndex);
        span.textContent = change.deletedText;
        decorations.push(Decoration.widget(change.fromB, span));
      }
    }
  }

  return {
    decorations: DecorationSet.create(newContent, decorations),
    portals,
  };
}

export function HistoryEditor({
  title,
  previousTitle,
  content,
  previousContent,
  prevHistoryId,
  persistedDiff,
  isDiffLoading = false,
  isPreviousLoading,
  isPreviousError,
}: HistoryEditorProps) {
  const setDiffCounts = useSetAtom(diffCountsAtom);
  const setDiffState = useSetAtom(diffStateAtom);
  const decorationSetRef = useRef<DecorationSet>(DecorationSet.empty);

  const editor = useEditor({
    extensions: mainExtensions,
    editable: false,
  });

  const titleDiff = useMemo(
    () =>
      prevHistoryId && previousTitle !== undefined
        ? computeTitleDiff(previousTitle, title)
        : null,
    [prevHistoryId, previousTitle, title],
  );
  const titleAdded = titleDiff?.addedCount ?? 0;
  const titleDeleted = titleDiff?.deletedCount ?? 0;

  useEffect(() => {
    if (!editor || !content) return;
    decorationSetRef.current = DecorationSet.empty;
    editor.commands.setContent(content);
  }, [editor, content]);

  const cached =
    persistedDiff?.status === "ready" &&
    persistedDiff.fromHistoryId === prevHistoryId
      ? persistedDiff
      : null;
  const tooLarge = persistedDiff?.status === "too_large";
  const pending =
    isDiffLoading ||
    persistedDiff?.status === "pending" ||
    persistedDiff?.status === "running";
  const request = useMemo(() => {
    if (
      !editor ||
      !content ||
      !prevHistoryId ||
      cached ||
      tooLarge ||
      pending ||
      isPreviousLoading ||
      !previousContent
    )
      return null;
    return {
      schemaSpec: extractSchemaSpec(editor.schema),
      previousContent,
      content,
    };
  }, [
    editor,
    content,
    prevHistoryId,
    cached,
    tooLarge,
    pending,
    isPreviousLoading,
    previousContent,
  ]);
  const [computed, setComputed] = useState<{
    request: typeof request;
    result: DiffWorkerResult | DiffWorkerError;
  } | null>(null);

  useEffect(() => {
    if (!request) return;
    let worker: Worker | undefined;
    const fail = (error: unknown) => {
      console.error("History diff worker failed:", error);
      setComputed({
        request,
        result: { type: "error", message: String(error) },
      });
      worker?.terminate();
    };
    try {
      worker = new Worker(
        new URL("../workers/diff.worker.ts", import.meta.url),
        { type: "module" },
      );
      worker.onmessage = ({
        data,
      }: MessageEvent<DiffWorkerResult | DiffWorkerError>) => {
        setComputed({ request, result: data });
        worker.terminate();
      };
      worker.onerror = fail;
      worker.onmessageerror = fail;
      worker.postMessage(request);
    } catch (error) {
      fail(error);
    }
    return () => {
      if (!worker) return;
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
    };
  }, [request]);

  const result =
    cached ??
    (request && computed?.request === request ? computed.result : null);
  const view = useMemo(() => {
    if (!editor || !content || !prevHistoryId || !result) return null;
    if ("type" in result && result.type === "error")
      return { error: result.message };
    try {
      return {
        ...buildDecorations(
          editor.schema,
          content,
          result.changes,
          titleAdded + titleDeleted,
        ),
        added: result.addedCount + titleAdded,
        deleted: result.deletedCount + titleDeleted,
      };
    } catch (error) {
      return { error };
    }
  }, [editor, content, prevHistoryId, result, titleAdded, titleDeleted]);

  useEffect(() => {
    if (!editor) return;
    const ready = view && "decorations" in view ? view : null;
    decorationSetRef.current = ready?.decorations ?? DecorationSet.empty;
    editor.setOptions({
      editorProps: {
        ...editor.options.editorProps,
        decorations: () => decorationSetRef.current,
      },
    });
    const added = ready?.added ?? (tooLarge ? titleAdded : 0);
    const deleted = ready?.deleted ?? (tooLarge ? titleDeleted : 0);
    setDiffCounts(
      ready || added + deleted
        ? { added, deleted, total: added + deleted }
        : null,
    );
    if (!content || !prevHistoryId) setDiffState("idle");
    else if (view && "error" in view) {
      console.error("History diff failed:", view.error);
      setDiffState("error");
    } else if (ready) setDiffState("ready");
    else if (tooLarge) setDiffState("tooLarge");
    else if (pending || request) setDiffState("computing");
    else setDiffState(isPreviousError ? "error" : "loadingPrevious");
  }, [
    editor,
    view,
    content,
    prevHistoryId,
    request,
    pending,
    tooLarge,
    titleAdded,
    titleDeleted,
    isPreviousError,
    setDiffCounts,
    setDiffState,
  ]);

  return (
    <div className={historyClasses.historyEditor}>
      <Title order={1} className={historyClasses.historyTitle}>
        {titleDiff
          ? titleDiff.segments.map((segment, i) =>
              segment.type === "unchanged" ? (
                <span key={i}>{segment.value}</span>
              ) : (
                <span
                  key={i}
                  className={
                    segment.type === "added"
                      ? "history-diff-added"
                      : "history-diff-deleted"
                  }
                  data-diff-index={segment.diffIndex}
                >
                  {segment.value}
                </span>
              ),
            )
          : title}
      </Title>
      {editor && <EditorContent editor={editor} />}
      {view && "portals" in view && view.portals}
    </div>
  );
}
