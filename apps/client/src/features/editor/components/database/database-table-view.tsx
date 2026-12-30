import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { ScrollArea, UnstyledButton } from "@mantine/core";
import type { Transaction } from "@tiptap/pm/state";
import type { CSSProperties } from "react";
import { IconPlus } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import {
  addDatabaseColumn,
  deleteDatabaseColumn,
  deleteDatabaseRow,
  moveDatabaseCard,
  moveDatabaseRow,
  setDatabaseCellValue,
  updateDatabaseView,
  type DatabaseAlign,
  type DatabaseCellAligns,
  type DatabaseCellValue,
  type DatabaseGroup,
  type DatabaseRowData,
  type DatabaseViewPatch,
} from "@docmost/editor-ext";
import {
  cellAlign,
  createRow,
  groupValues,
  orderedGroupRowIds,
  patchView,
  useViewGroups,
  useViewRows,
  visibleColumns,
  type DatabaseContext,
} from "./database-context";
import { toggleCheckbox, type EditDoneReason } from "./database-cells";
import {
  DatabaseTableHeader,
  ROW_NUMBER_WIDTH,
  columnWidth,
} from "./database-table-header";
import { DatabaseTableRow } from "./database-table-row";
import { DatabaseTableGroupRow } from "./database-table-group";
import { elementAt, hitTestList, usePointerDrag } from "./use-pointer-drag";
import { useStickyHeader } from "./use-sticky-header";
import { moveItem, planRowMoves } from "./database-utils";
import { pasteIntoTable, rangeToTSV } from "./database-clipboard";
import { DatabaseRangeBar } from "./database-bulk-bar";
import { DatabaseRowActionBar } from "./database-row-action-bar";
import { DatabaseTableRowMenu } from "./database-table-row-menu";
import { GroupName } from "./database-kanban-group";
import classes from "./database.module.css";

export interface CellPosition {
  rowId: string;
  columnId: string;
  groupKey: string | null;
}

interface RowEntry {
  row: DatabaseRowData;
  groupKey: string | null;
}

function instanceKey(rowId: string, groupKey: string | null) {
  return groupKey === null ? rowId : `${groupKey}:${rowId}`;
}

interface RowDragData {
  rowId: string;
  groupKey: string | null;
}

interface RowDropTarget {
  groupKey: string | null;
  index: number;
}

function escapeSelectorValue(value: string) {
  return typeof CSS !== "undefined" && CSS.escape
    ? CSS.escape(value)
    : value.replace(/["\\]/g, "\\$&");
}

interface RowMoveState {
  canMoveUp: boolean;
  canMoveDown: boolean;
}

const NO_ROW_MOVE: RowMoveState = { canMoveUp: false, canMoveDown: false };
const GUTTER_WIDTH = 72;
const PAGE_SIZE = 50;
const HEADER_ROW = "__header";
const ADD_COLUMN_WIDTH = 40;

function moveColumnBefore(
  db: DatabaseContext,
  columnId: string,
  beforeId: string | null,
) {
  if (columnId === beforeId) return;
  const entries = [...db.view.columns];
  const from = entries.findIndex((entry) => entry.id === columnId);
  if (from < 0) return;
  const [entry] = entries.splice(from, 1);
  const to = beforeId
    ? entries.findIndex((item) => item.id === beforeId)
    : entries.length;
  if (to < 0 || to === from) return;
  entries.splice(to, 0, entry);
  patchView(db, { columns: entries });
}

export default function DatabaseTableView({ db }: { db: DatabaseContext }) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const columns = visibleColumns(db);
  const viewRows = useViewRows(db);
  const [selection, setSelection] = useState<CellPosition | null>(null);
  const [editing, setEditing] = useState<{ initialText?: string } | null>(null);
  const [frozen, setFrozen] = useState<string[] | null>(null);
  const [menuColumnId, setMenuColumnId] = useState<string | null>(null);
  const [liveWidths, setLiveWidths] = useState<Record<string, number>>({});
  const [rowDrop, setRowDrop] = useState<RowDropTarget | null>(null);
  const [groupDrop, setGroupDrop] = useState<number | null>(null);
  const [columnDrop, setColumnDrop] = useState<number | null>(null);
  const [localExpanded, setLocalExpanded] = useState<Record<string, string[]>>(
    {},
  );
  const collapsed = useMemo(() => {
    const expanded = new Set(localExpanded[db.view.id] ?? []);
    return new Set(
      db.view.collapsedGroups.filter(
        (key) => db.editable || !expanded.has(key),
      ),
    );
  }, [db.view.collapsedGroups, db.editable, db.view.id, localExpanded]);
  const [rangeEnd, setRangeEnd] = useState<CellPosition | null>(null);
  const rangeDragCleanupRef = useRef<(() => void) | null>(null);
  const select = (position: CellPosition | null) => {
    setSelection(position);
    setRangeEnd(null);
  };
  const [limits, setLimits] = useState<Record<string, number>>({});
  const limitOf = (key: string) => limits[key] ?? PAGE_SIZE;
  const sinkRef = useRef<HTMLTextAreaElement>(null);
  useStickyHeader(tableRef);

  useEffect(
    () => () => {
      rangeDragCleanupRef.current?.();
      rangeDragCleanupRef.current = null;
    },
    [],
  );

  const ordered = useMemo(() => {
    if (!frozen) return viewRows;
    const byId = new Map(db.rows.map((row) => [row.id, row]));
    const kept = frozen
      .map((id) => byId.get(id))
      .filter(Boolean) as DatabaseRowData[];
    const keptIds = new Set(frozen);
    return [...kept, ...viewRows.filter((row) => !keptIds.has(row.id))];
  }, [frozen, viewRows, db.rows]);
  const grouping = useViewGroups(db, ordered);
  const visibleEntries = useMemo<RowEntry[]>(() => {
    if (grouping) {
      return grouping.groups
        .filter((group) => !collapsed.has(group.key))
        .flatMap((group) =>
          group.rows.slice(0, limitOf(group.key)).map((row) => ({
            row,
            groupKey: group.key,
          })),
        );
    }
    return ordered.slice(0, limitOf("")).map((row) => ({
      row,
      groupKey: null,
    }));
  }, [grouping, ordered, collapsed, limits]);
  const rows = useMemo(
    () => visibleEntries.map((entry) => entry.row),
    [visibleEntries],
  );
  const pasteEntries = useMemo<RowEntry[]>(
    () =>
      grouping
        ? visibleEntries
        : ordered.map((row) => ({ row, groupKey: null })),
    [grouping, visibleEntries, ordered],
  );
  const pasteRows = useMemo(
    () => pasteEntries.map((entry) => entry.row),
    [pasteEntries],
  );
  const rowMoveStates = useMemo(() => {
    const states = new Map<string, RowMoveState>();
    if (db.view.sorts.length) return states;
    if (grouping) {
      for (const group of grouping.groups) {
        const visibleCount = Math.min(
          group.rows.length,
          limits[group.key] ?? PAGE_SIZE,
        );
        group.rows.forEach((row, index) => {
          states.set(instanceKey(row.id, group.key), {
            canMoveUp: index > 0,
            canMoveDown: index < visibleCount - 1,
          });
        });
      }
      return states;
    }
    viewRows.forEach((row, index) => {
      states.set(instanceKey(row.id, null), {
        canMoveUp: index > 0,
        canMoveDown: index < viewRows.length - 1,
      });
    });
    return states;
  }, [db.view.sorts.length, grouping, limits, viewRows]);
  const groupTargets = useMemo(
    () =>
      grouping
        ? grouping.groups.map((group) => ({
            key: group.key,
            label: <GroupName column={grouping.column} group={group} />,
          }))
        : [],
    [grouping],
  );

  useEffect(() => {
    const positionValid = (
      entries: RowEntry[],
      position: CellPosition,
    ) =>
      (position.rowId === HEADER_ROW ||
        entries.some(
          (entry) =>
            entry.row.id === position.rowId &&
            entry.groupKey === position.groupKey,
        )) &&
      columns.some((column) => column.id === position.columnId);
    if (selection && !positionValid(visibleEntries, selection)) {
      setSelection(null);
      setEditing(null);
      setRangeEnd(null);
      return;
    }
    if (rangeEnd && !positionValid(pasteEntries, rangeEnd)) {
      setRangeEnd(null);
    }
  }, [visibleEntries, pasteEntries, columns, selection, rangeEnd]);

  const focusGrid = () => {
    containerRef.current?.focus({ preventScroll: true });
    db.blurEditor?.();
  };

  useEffect(() => {
    const editor = db.editor;
    if (!editor) return;
    const clear = () => {
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active.closest("[data-db-focus]")
      ) {
        return;
      }
      setSelection(null);
      setRangeEnd(null);
      setEditing(null);
    };
    editor.on("focus", clear);
    editor.on("selectionUpdate", clear);
    return () => {
      editor.off("focus", clear);
      editor.off("selectionUpdate", clear);
    };
  }, [db.editor]);
  const freeze = (extra?: {
    id: string;
    afterId: string | null | undefined;
  }) => {
    const ids = [...new Set(visibleEntries.map((entry) => entry.row.id))];
    if (extra) {
      const at =
        extra.afterId === undefined
          ? ids.length
          : extra.afterId === null
            ? 0
            : ids.indexOf(extra.afterId) + 1;
      ids.splice(at, 0, extra.id);
    }
    setFrozen(ids);
  };

  const startEdit = (position: CellPosition, initialText?: string) => {
    if (position.rowId === HEADER_ROW) {
      setMenuColumnId(position.columnId);
      return;
    }
    const column = columns.find((item) => item.id === position.columnId);
    const entry = visibleEntries.find(
      (item) =>
        item.row.id === position.rowId &&
        item.groupKey === position.groupKey,
    );
    if (!db.editable || !column || !entry) return;
    select(position);
    if (column.type === "checkbox") {
      toggleCheckbox(db, entry.row, column);
      return;
    }
    if (!frozen) freeze();
    setEditing({ initialText });
  };

  const move = (rowDelta: number, columnDelta: number, wrap = false) => {
    if (!columns.length) return;
    if (!selection) {
      const first = visibleEntries[0];
      select({
        rowId: first?.row.id ?? HEADER_ROW,
        columnId: columns[0].id,
        groupKey: first?.groupKey ?? null,
      });
      return;
    }
    let r =
      selection.rowId === HEADER_ROW
        ? -1
        : visibleEntries.findIndex(
            (entry) =>
              entry.row.id === selection.rowId &&
              entry.groupKey === selection.groupKey,
          );
    let c =
      columns.findIndex((column) => column.id === selection.columnId) +
      columnDelta;
    if (wrap && c >= columns.length) [r, c] = [r + 1, 0];
    if (wrap && c < 0) [r, c] = [r - 1, columns.length - 1];
    r = Math.min(Math.max(r + rowDelta, -1), visibleEntries.length - 1);
    c = Math.min(Math.max(c, 0), columns.length - 1);
    const next = r < 0 ? null : visibleEntries[r];
    select({
      rowId: next?.row.id ?? HEADER_ROW,
      columnId: columns[c].id,
      groupKey: next?.groupKey ?? null,
    });
  };

  const selectedRange = () => {
    if (!selection || selection.rowId === HEADER_ROW) return null;
    const end = rangeEnd ?? selection;
    const index = (position: CellPosition) => ({
      r: pasteEntries.findIndex(
        (entry) =>
          entry.row.id === position.rowId &&
          entry.groupKey === position.groupKey,
      ),
      c: columns.findIndex((column) => column.id === position.columnId),
    });
    const a = index(selection);
    const b = index(end);
    if (a.r < 0 || a.c < 0 || b.r < 0 || b.c < 0) return null;
    return {
      top: Math.min(a.r, b.r),
      bottom: Math.max(a.r, b.r),
      left: Math.min(a.c, b.c),
      right: Math.max(a.c, b.c),
    };
  };
  const range = selectedRange();
  const rangeEntries = range
    ? pasteEntries.slice(range.top, range.bottom + 1)
    : [];
  const rangeRows = rangeEntries.map((entry) => entry.row);
  const rangeColumns = range ? columns.slice(range.left, range.right + 1) : [];
  const multiCell = rangeRows.length * rangeColumns.length > 1;
  const rangeRowKeys = new Set(
    multiCell
      ? rangeEntries.map((entry) => instanceKey(entry.row.id, entry.groupKey))
      : [],
  );
  const rangeColumnIds = new Set(rangeColumns.map((column) => column.id));

  const extend = (rowDelta: number, columnDelta: number) => {
    if (!selection || selection.rowId === HEADER_ROW) return;
    const end = rangeEnd ?? selection;
    const r = Math.min(
      Math.max(
        pasteEntries.findIndex(
          (entry) =>
            entry.row.id === end.rowId && entry.groupKey === end.groupKey,
        ) + rowDelta,
        0,
      ),
      pasteEntries.length - 1,
    );
    const c = Math.min(
      Math.max(
        columns.findIndex((column) => column.id === end.columnId) + columnDelta,
        0,
      ),
      columns.length - 1,
    );
    if (r < 0 || c < 0) return;
    setRangeEnd({
      rowId: pasteEntries[r].row.id,
      columnId: columns[c].id,
      groupKey: pasteEntries[r].groupKey,
    });
  };

  const clearRange = () =>
    db.apply((tr, pos) => {
      for (const row of rangeRows)
        for (const column of rangeColumns)
          setDatabaseCellValue(tr, pos, row.id, column.id, null);
    });

  const clipboard = (kind: "copy" | "cut" | "paste") => {
    const sink = sinkRef.current;
    if (!sink || !range) return false;
    sink.value =
      kind === "paste" ? "" : rangeToTSV(db, rangeRows, rangeColumns);
    sink.focus({ preventScroll: true });
    sink.select();
    setTimeout(() => {
      if (kind === "cut") clearRange();
      if (document.activeElement === sink) focusGrid();
    }, 0);
    return true;
  };

  const paste = (text: string) => {
    if (!range || !db.editable) return;
    const rangeTopEntry = pasteEntries[range.top];
    const anchorGroupKey = grouping
      ? (rangeTopEntry?.groupKey ?? selection?.groupKey ?? null)
      : null;
    const anchorGroup =
      grouping && anchorGroupKey !== null
        ? (grouping.groups.find((group) => group.key === anchorGroupKey) ??
          null)
        : null;
    const anchorRowIds = anchorGroup
      ? orderedGroupRowIds(db, anchorGroup.key)
      : [];
    const result = pasteIntoTable(
      db,
      text,
      pasteRows,
      columns,
      {
        top: range.top,
        left: range.left,
        height: range.bottom - range.top + 1,
        width: range.right - range.left + 1,
      },
      grouping && anchorGroup
        ? {
            key: anchorGroup.key,
            values: groupValues(grouping.column, anchorGroup),
            rowIds: anchorRowIds,
          }
        : undefined,
    );
    if (!result?.rowIds.length) return;
    if (grouping) {
      const created = result.createdRowIds.length;
      if (created > 0 && anchorGroup && anchorGroupKey !== null) {
        const needed = anchorRowIds.length + created;
        setLimits((current) => ({
          ...current,
          [anchorGroupKey]: Math.max(
            current[anchorGroupKey] ?? PAGE_SIZE,
            needed,
          ),
        }));
      }
    } else {
      const shown = range.top + result.rowIds.length;
      if (shown > limitOf(""))
        setLimits((current) => ({ ...current, "": shown }));
    }
    const lastEntry = pasteEntries[range.top + result.rowIds.length - 1];
    const firstGroupKey = grouping
      ? (rangeTopEntry?.groupKey ?? anchorGroupKey)
      : null;
    const lastGroupKey = grouping
      ? (lastEntry?.groupKey ?? anchorGroupKey)
      : null;
    setSelection({
      rowId: result.rowIds[0],
      columnId: result.columnIds[0],
      groupKey: firstGroupKey,
    });
    setRangeEnd(
      result.rowIds.length * result.columnIds.length > 1
        ? {
            rowId: result.rowIds[result.rowIds.length - 1],
            columnId: result.columnIds[result.columnIds.length - 1],
            groupKey: lastGroupKey,
          }
        : null,
    );
  };

  const finishEdit = (reason: EditDoneReason) => {
    setEditing(null);
    setFrozen(null);
    if (reason === "enter") move(1, 0);
    if (reason === "tab") move(0, 1, true);
    if (reason === "shiftTab") move(0, -1, true);
    if (reason !== "blur") focusGrid();
  };

  const addRow = (
    side: { afterRowId?: string; beforeRowId?: string } = {},
    values?: Record<string, DatabaseCellValue>,
    groupKey = "",
    extra?: (tr: Transaction, pos: number, rowId: string) => void,
    minLimit = 0,
  ) => {
    const id = createRow(db, { ...side, values }, extra);
    if (!id) return;
    setLimits((current) => ({
      ...current,
      [groupKey]: Math.max((current[groupKey] ?? PAGE_SIZE) + 1, minLimit),
    }));
    const targetGroupKey = grouping && groupKey ? groupKey : null;
    const afterId = side.beforeRowId
      ? (visibleEntries[
          visibleEntries.findIndex(
            (entry) =>
              entry.row.id === side.beforeRowId &&
              entry.groupKey === targetGroupKey,
          ) - 1
        ]?.row.id ?? null)
      : side.afterRowId;
    freeze({ id, afterId });
    if (!columns.length) return;
    select({
      rowId: id,
      columnId: columns[0].id,
      groupKey: targetGroupKey,
    });
    setEditing({});
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      editing ||
      event.target !== event.currentTarget ||
      event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229
    )
      return;
    const mod = event.metaKey || event.ctrlKey;
    const handled = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    const arrows: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    if (arrows[event.key]) {
      handled();
      const [rowDelta, columnDelta] = arrows[event.key];
      if (event.shiftKey && selection) return extend(rowDelta, columnDelta);
      return move(rowDelta, columnDelta);
    }
    const key = event.key.toLowerCase();
    if (mod && !event.altKey && ["c", "x", "v"].includes(key)) {
      if (key !== "c" && !db.editable) return;
      if (clipboard(key === "c" ? "copy" : key === "x" ? "cut" : "paste"))
        event.stopPropagation();
      return;
    }
    if (mod && key === "a" && pasteRows.length && columns.length) {
      handled();
      setSelection({
        rowId: pasteEntries[0].row.id,
        columnId: columns[0].id,
        groupKey: pasteEntries[0].groupKey,
      });
      setRangeEnd({
        rowId: pasteEntries[pasteEntries.length - 1].row.id,
        columnId: columns[columns.length - 1].id,
        groupKey: pasteEntries[pasteEntries.length - 1].groupKey,
      });
      return;
    }
    switch (event.key) {
      case "Tab":
        if (!selection) return;
        handled();
        return move(0, event.shiftKey ? -1 : 1, true);
      case "Escape":
        if (selection) {
          handled();
          return select(null);
        }
        return;
    }
    if (!selection || !db.editable) return;
    if (selection.rowId === HEADER_ROW) {
      if (event.key === "Enter") {
        handled();
        startEdit(selection);
      }
      return;
    }
    if (event.key === "Enter") {
      if (event.shiftKey) return;
      handled();
      startEdit(selection);
    } else if (event.key === "Backspace" || event.key === "Delete") {
      handled();
      clearRange();
    } else if (event.key.length === 1 && !mod && !event.altKey) {
      const column = columns.find((item) => item.id === selection.columnId);
      if (
        column &&
        (["text", "number", "url"].includes(column.type) ||
          (column.type === "progress" && /\d/.test(event.key)))
      ) {
        handled();
        startEdit(selection, event.key);
      } else if (event.key === " ") {
        handled();
        startEdit(selection);
      }
    }
  };

  const moveBlocked = db.view.sorts.length
    ? t("Remove sorting to reorder rows")
    : null;
  const dragBlocked =
    !grouping && db.view.sorts.length
      ? t("Remove sorting to reorder rows")
      : null;
  const rowDrag = usePointerDrag<RowDragData>({
    onMove: (drag, x, y) => setRowDrop(rowDropTargetAt(drag, x, y)),
    onDrop: (drag, x, y) => {
      setRowDrop(null);
      const target = rowDropTargetAt(drag, x, y);
      if (!target) return;
      if (!grouping) {
        const before = beforeRowIdAt(target.index);
        db.apply((tr, pos) =>
          moveDatabaseRow(tr, pos, drag.rowId, before),
        );
        return;
      }
      if (target.groupKey === null) return;
      const group = grouping.groups.find(
        (item) => item.key === target.groupKey,
      );
      if (!group) return;
      const sorted = db.view.sorts.length > 0;
      if (sorted && target.groupKey === drag.groupKey) return;
      const visible = group.rows
        .slice(0, limitOf(group.key))
        .filter((row) => row.id !== drag.rowId);
      const withoutDragged = group.rows.filter(
        (row) => row.id !== drag.rowId,
      );
      const beforeRowId =
        (target.index < visible.length
          ? visible[target.index]
          : withoutDragged[visible.length]
        )?.id ?? null;
      if (!sorted && target.index >= limitOf(group.key)) {
        setLimits((current) => ({
          ...current,
          [group.key]: target.index + 1,
        }));
      }
      db.apply((tr, pos) =>
        moveDatabaseCard(tr, pos, db.view.id, {
          rowId: drag.rowId,
          fromKey: drag.groupKey ?? "",
          toKey: target.groupKey,
          beforeRowId,
        }),
      );
    },
    onCancel: () => setRowDrop(null),
    scrollContainer: () => viewportRef.current,
    cursor: "grabbing",
  });

  const groupDrag = usePointerDrag<string>({
    onMove: (_, x, y) =>
      setGroupDrop(
        hitTestList(containerRef.current, "tr[data-group-key]", "y", x, y),
      ),
    onDrop: (key, x, y) => {
      setGroupDrop(null);
      if (!grouping) return;
      const to = hitTestList(
        containerRef.current,
        "tr[data-group-key]",
        "y",
        x,
        y,
      );
      const keys = grouping.groups.map((group) => group.key);
      const from = keys.indexOf(key);
      if (from < 0 || to === from || to === from + 1) return;
      const reordered = moveItem(keys, from, to);
      patchView(db, {
        groupOrder: [
          ...reordered,
          ...grouping.allKeys.filter((item) => !reordered.includes(item)),
        ],
      });
    },
    onCancel: () => setGroupDrop(null),
    scrollContainer: () => viewportRef.current,
    cursor: "grabbing",
  });

  const columnDropIndex = (x: number, y: number) =>
    Math.max(
      hitTestList(containerRef.current, "th[data-column-id]", "x", x, y),
      1,
    );
  const columnDrag = usePointerDrag<string>({
    onMove: (_, x, y) => setColumnDrop(columnDropIndex(x, y)),
    onDrop: (columnId, x, y) => {
      setColumnDrop(null);
      moveColumnBefore(
        db,
        columnId,
        columns[columnDropIndex(x, y)]?.id ?? null,
      );
    },
    onCancel: () => setColumnDrop(null),
    scrollContainer: () => viewportRef.current,
    cursor: "grabbing",
  });

  function columnDropLeft(index: number): number {
    return (
      GUTTER_WIDTH +
      rowNumberWidth +
      columns
        .slice(0, index)
        .reduce((sum, column) => sum + columnWidth(db, column, liveWidths), 0)
    );
  }

  function visibleDropIndex(x: number, y: number): number | null {
    const element = elementAt(x, y, "tr[data-row-id]");
    if (!element || !containerRef.current?.contains(element)) return null;
    const rect = element.getBoundingClientRect();
    const index = rows.findIndex((row) => row.id === element.dataset.rowId);
    return index < 0 ? null : index + (y > rect.top + rect.height / 2 ? 1 : 0);
  }

  function groupedDropTarget(
    drag: RowDragData,
    x: number,
    y: number,
  ): RowDropTarget | null {
    const container = containerRef.current;
    if (!container) return null;
    const element = elementAt(
      x,
      y,
      "tr[data-row-id], tr[data-group-key], tr[data-row-group]",
    );
    if (!element || !container.contains(element)) return null;
    const groupKey =
      element.dataset.rowGroup ?? element.dataset.groupKey ?? null;
    if (groupKey === null) return null;
    const rowElements = [
      ...container.querySelectorAll<HTMLElement>(
        `tr[data-row-id][data-row-group="${escapeSelectorValue(groupKey)}"]`,
      ),
    ].filter((rowElement) => rowElement.dataset.rowId !== drag.rowId);
    const index = rowElements.findIndex((rowElement) => {
      const rect = rowElement.getBoundingClientRect();
      return y < rect.top + rect.height / 2;
    });
    return { groupKey, index: index < 0 ? rowElements.length : index };
  }

  function rowDropTargetAt(
    drag: RowDragData,
    x: number,
    y: number,
  ): RowDropTarget | null {
    if (!grouping) {
      const index = visibleDropIndex(x, y);
      return index === null ? null : { groupKey: null, index };
    }
    const target = groupedDropTarget(drag, x, y);
    if (!target) return null;
    if (db.view.sorts.length && target.groupKey === drag.groupKey) return null;
    return target;
  }

  function beforeRowIdAt(index: number): string | null {
    if (index < rows.length) return rows[index].id;
    const docIndex = db.rows.findIndex(
      (row) => row.id === rows[rows.length - 1]?.id,
    );
    return db.rows[docIndex + 1]?.id ?? null;
  }

  const rowNumberWidth = db.view.showRowNumbers ? ROW_NUMBER_WIDTH : 0;
  const dataWidth =
    rowNumberWidth +
    columns.reduce(
      (sum, column) => sum + columnWidth(db, column, liveWidths),
      0,
    );
  const tableWidth = GUTTER_WIDTH + dataWidth;
  const addColumnWidth = db.editable ? ADD_COLUMN_WIDTH : 0;

  const toggleGroup = (key: string) => {
    if (!db.editable) {
      setLocalExpanded((current) => {
        const list = current[db.view.id] ?? [];
        if (list.includes(key)) return current;
        return { ...current, [db.view.id]: [...list, key] };
      });
      return;
    }
    patchView(db, {
      collapsedGroups: collapsed.has(key)
        ? db.view.collapsedGroups.filter((item) => item !== key)
        : [...db.view.collapsedGroups, key],
    });
  };

  const addRowToGroup = (group: DatabaseGroup) => {
    if (!grouping || !db.editable) return;
    const values = groupValues(grouping.column, group);
    const minLimit = group.rows.length + 1;
    addRow(
      {},
      values,
      group.key,
      (tr, pos, newId) => {
        const patch: DatabaseViewPatch = {};
        if (!db.view.sorts.length) {
          const ids = orderedGroupRowIds(db, group.key);
          ids.push(newId);
          patch.cardOrder = { ...db.view.cardOrder, [group.key]: ids };
        }
        if (db.view.collapsedGroups.includes(group.key)) {
          patch.collapsedGroups = db.view.collapsedGroups.filter(
            (key) => key !== group.key,
          );
        }
        if (Object.keys(patch).length)
          updateDatabaseView(tr, pos, db.view.id, patch);
      },
      minLimit,
    );
  };

  const insertRowNear = (
    rowId: string,
    groupKey: string | null,
    side: "above" | "below",
  ) => {
    const group =
      grouping && groupKey !== null
        ? grouping.groups.find((item) => item.key === groupKey)
        : null;
    const values =
      grouping && group ? groupValues(grouping.column, group) : undefined;
    const placeInGroup =
      grouping && group && !db.view.sorts.length
        ? (tr: Transaction, pos: number, newId: string) => {
            const ids = orderedGroupRowIds(db, group.key);
            const index = ids.indexOf(rowId);
            const at =
              index < 0
                ? side === "above"
                  ? 0
                  : ids.length
                : index + (side === "below" ? 1 : 0);
            ids.splice(at, 0, newId);
            updateDatabaseView(tr, pos, db.view.id, {
              cardOrder: {
                ...db.view.cardOrder,
                [groupKey ?? ""]: ids,
              },
            });
          }
        : undefined;
    addRow(
      side === "above" ? { beforeRowId: rowId } : { afterRowId: rowId },
      values,
      groupKey ?? "",
      placeInGroup,
    );
  };

  const moveRowBy = (
    rowId: string,
    groupKey: string | null,
    direction: "up" | "down",
  ) => {
    if (grouping) {
      const group =
        groupKey !== null
          ? grouping.groups.find((item) => item.key === groupKey)
          : undefined;
      if (!group) return;
      const rows = group.rows;
      const index = rows.findIndex((row) => row.id === rowId);
      if (index < 0) return;
      const visibleCount = Math.min(rows.length, limitOf(group.key));
      let beforeRowId: string | null;
      if (direction === "up") {
        if (index <= 0) return;
        beforeRowId = rows[index - 1].id;
      } else {
        if (index >= visibleCount - 1) return;
        beforeRowId = rows[index + 2]?.id ?? null;
      }
      db.apply((tr, pos) =>
        moveDatabaseCard(tr, pos, db.view.id, {
          rowId,
          fromKey: group.key,
          toKey: group.key,
          beforeRowId,
        }),
      );
      return;
    }
    const moves = planRowMoves(
      db.rows.map((row) => row.id),
      viewRows.map((row) => row.id),
      new Set([rowId]),
      direction,
    );
    if (!moves.length) return;
    db.apply((tr, pos) => {
      for (const move of moves)
        moveDatabaseRow(tr, pos, move.rowId, move.beforeRowId);
    });
  };

  const clearRowValues = (rowId: string) => {
    db.apply((tr, pos) => {
      for (const column of db.columns)
        setDatabaseCellValue(tr, pos, rowId, column.id, null);
    });
  };

  const deleteRowById = (rowId: string) => {
    db.apply((tr, pos) => deleteDatabaseRow(tr, pos, rowId));
  };

  const clearCell = (rowId: string, columnId: string) => {
    db.apply((tr, pos) =>
      setDatabaseCellValue(tr, pos, rowId, columnId, null),
    );
  };

  const setCellsAlign = (
    rowsToAlign: DatabaseRowData[],
    columnsToAlign: { id: string }[],
    align: DatabaseAlign,
  ) => {
    const next: DatabaseCellAligns = {};
    for (const [rowId, map] of Object.entries(db.view.cellAligns ?? {})) {
      next[rowId] = { ...map };
    }
    for (const row of rowsToAlign) {
      next[row.id] = { ...(next[row.id] ?? {}) };
      for (const column of columnsToAlign) next[row.id][column.id] = align;
    }
    patchView(db, { cellAligns: next });
  };

  const addColumnRelative = (columnId: string, side: "left" | "right") => {
    if (side === "left" && columnId === db.columns[0]?.id) return;
    db.apply((tr, pos) => {
      addDatabaseColumn(
        tr,
        pos,
        { name: t("Text"), type: "text" },
        { anchorId: columnId, side },
      );
    });
  };

  const deleteColumnById = (columnId: string) => {
    if (columnId === db.columns[0]?.id) return;
    db.apply((tr, pos) => deleteDatabaseColumn(tr, pos, columnId));
    select(null);
    focusGrid();
  };

  const duplicateRow = (rowId: string, groupKey: string | null) => {
    const source = db.rows.find((row) => row.id === rowId);
    if (!source) return;
    const sourceGroup =
      grouping && groupKey !== null
        ? (grouping.groups.find((group) => group.key === groupKey) ?? null)
        : null;
    const targetKey = sourceGroup?.key ?? "";
    const id = createRow(
      db,
      { afterRowId: rowId, values: { ...source.values } },
      (tr, pos, newId) => {
        if (!grouping || db.view.sorts.length) return;
        const ids = sourceGroup
          ? orderedGroupRowIds(db, sourceGroup.key)
          : [];
        const at = ids.indexOf(rowId);
        ids.splice(at < 0 ? ids.length : at + 1, 0, newId);
        updateDatabaseView(tr, pos, db.view.id, {
          cardOrder: { ...db.view.cardOrder, [targetKey]: ids },
        });
      },
    );
    if (!id) return;
    setLimits((current) => ({
      ...current,
      [targetKey]: (current[targetKey] ?? PAGE_SIZE) + 1,
    }));
  };

  const moveRowToGroup = (
    rowId: string,
    fromKey: string | null,
    toKey: string,
  ) => {
    if (!grouping) return;
    const sourceKey = fromKey ?? "";
    if (sourceKey === toKey) return;
    db.apply((tr, pos) =>
      moveDatabaseCard(tr, pos, db.view.id, {
        rowId,
        fromKey: sourceKey,
        toKey,
        beforeRowId: null,
      }),
    );
  };

  const deleteRangeRows = () => {
    const ids = [...new Set(rangeRows.map((row) => row.id))];
    if (!ids.length) return;
    db.apply((tr, pos) => {
      for (const id of ids) deleteDatabaseRow(tr, pos, id);
    });
    select(null);
    focusGrid();
  };

  const deleteRangeColumns = () => {
    const titleId = db.columns[0]?.id;
    const ids = rangeColumns
      .filter((column) => column.id !== titleId)
      .map((column) => column.id);
    if (!ids.length) return;
    db.apply((tr, pos) => {
      for (const id of ids) deleteDatabaseColumn(tr, pos, id);
    });
    select(null);
    focusGrid();
  };

  const selectedColumn =
    selection && selection.rowId !== HEADER_ROW
      ? (columns.find((column) => column.id === selection.columnId) ?? null)
      : null;
  const selectedEntry =
    selection && selection.rowId !== HEADER_ROW
      ? (visibleEntries.find(
          (entry) =>
            entry.row.id === selection.rowId &&
            entry.groupKey === selection.groupKey,
        ) ?? null)
      : null;
  const selectedRow = selectedEntry?.row ?? null;
  const selectedGroupKey = grouping ? (selectedEntry?.groupKey ?? null) : null;
  const rowActionsVisible =
    !!selectedRow &&
    !!selectedColumn &&
    db.editable &&
    !editing &&
    !multiCell &&
    !rowDrag.dragging &&
    !groupDrag.dragging &&
    !columnDrag.dragging;
  const rowMoveState = (rowId: string, groupKey: string | null) =>
    rowMoveStates.get(instanceKey(rowId, groupKey)) ?? NO_ROW_MOVE;
  const selectedMoveState = selectedRow
    ? rowMoveState(selectedRow.id, selectedGroupKey)
    : NO_ROW_MOVE;
  const rangeAlignSet = new Set(
    rangeRows.flatMap((row) =>
      rangeColumns.map((column) => cellAlign(db, row.id, column)),
    ),
  );
  const rangeAlign =
    rangeAlignSet.size === 1 ? [...rangeAlignSet][0] : null;
  const selectedCellAlign =
    selectedRow && selectedColumn
      ? cellAlign(db, selectedRow.id, selectedColumn)
      : null;
  const canDeleteRangeColumns = rangeColumns.some(
    (column) => column.id !== db.columns[0]?.id,
  );

  const renderRow = (
    row: DatabaseRowData,
    number: number,
    key: string,
    options: { groupKey: string | null; dropBefore: boolean },
  ) => {
    const rowMove = rowMoveState(row.id, options.groupKey);
    const selected =
      selection?.rowId === row.id &&
      selection.groupKey === options.groupKey;
    const rangeSelected = rangeRowKeys.has(
      instanceKey(row.id, options.groupKey),
    );
    return (
    <DatabaseTableRow
      key={key}
      db={db}
      row={row}
      rowNumber={db.view.showRowNumbers ? number : null}
      columns={columns}
      selection={!multiCell && selected ? selection!.columnId : null}
      rangeColumns={rangeSelected ? rangeColumnIds : null}
      wrapColumns={wrapColumns}
      editing={selected && editing ? editing : null}
      dragging={
        rowDrag.dragging?.rowId === row.id &&
        rowDrag.dragging.groupKey === options.groupKey
      }
      rowGroup={options.groupKey}
      dropBefore={options.dropBefore}
      canDrag={db.editable}
      dragBlocked={dragBlocked}
      rowMenu={
        db.editable ? (
          <DatabaseTableRowMenu
            onAlign={(align) => setCellsAlign([row], columns, align)}
            canMoveUp={rowMove.canMoveUp}
            canMoveDown={rowMove.canMoveDown}
            moveBlocked={moveBlocked}
            onInsertAbove={() =>
              insertRowNear(row.id, options.groupKey, "above")
            }
            onInsertBelow={() =>
              insertRowNear(row.id, options.groupKey, "below")
            }
            onMoveUp={() => moveRowBy(row.id, options.groupKey, "up")}
            onMoveDown={() => moveRowBy(row.id, options.groupKey, "down")}
            onClearRow={() => clearRowValues(row.id)}
            onDuplicateRow={() => duplicateRow(row.id, options.groupKey)}
            groups={groupTargets}
            currentGroupKey={options.groupKey}
            onMoveToGroup={(groupKey) =>
              moveRowToGroup(row.id, options.groupKey, groupKey)
            }
            onDeleteRow={() => deleteRowById(row.id)}
            className={
              db.view.showRowNumbers
                ? `${classes.openButton} ${classes.hoverAction}`
                : classes.hoverAction
            }
            size={db.view.showRowNumbers ? "xs" : "sm"}
          />
        ) : undefined
      }
      onCellMouseDown={(columnId, shiftKey) => {
        focusGrid();
        if (shiftKey && selection && selection.rowId !== HEADER_ROW) {
          setRangeEnd({
            rowId: row.id,
            columnId,
            groupKey: options.groupKey,
          });
          return;
        }
        const position: CellPosition = {
          rowId: row.id,
          columnId,
          groupKey: options.groupKey,
        };
        select(position);
        const column = columns.find((item) => item.id === columnId);
        if (column?.type === "checkbox") startEdit(position);
        else startRangeDrag(position);
      }}
      onCellDoubleClick={(columnId) =>
        startEdit({
          rowId: row.id,
          columnId,
          groupKey: options.groupKey,
        })
      }
      onEditDone={finishEdit}
      onGripPointerDown={(event) =>
        rowDrag.onPointerDown(
          event,
          { rowId: row.id, groupKey: options.groupKey },
          event.currentTarget.closest("tr"),
        )
      }
    />
    );
  };

  const startRangeDrag = (anchor: CellPosition) => {
    const onMove = (event: globalThis.MouseEvent) => {
      const cell = elementAt(
        event.clientX,
        event.clientY,
        "td[data-column-id]",
      );
      const rowElement = cell?.closest<HTMLElement>("tr[data-row-id]");
      const rowId = rowElement?.dataset.rowId;
      const columnId = cell?.dataset.columnId;
      if (!rowId || !columnId || !containerRef.current?.contains(cell)) return;
      const groupKey = rowElement?.dataset.rowGroup ?? null;
      setRangeEnd(
        rowId === anchor.rowId &&
          groupKey === anchor.groupKey &&
          columnId === anchor.columnId
          ? null
          : { rowId, columnId, groupKey },
      );
    };
    const cleanup = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (rangeDragCleanupRef.current === cleanup)
        rangeDragCleanupRef.current = null;
    };
    const onUp = () => cleanup();
    rangeDragCleanupRef.current?.();
    rangeDragCleanupRef.current = cleanup;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const wrapColumns = new Set(
    db.view.columns.filter((entry) => entry.wrap).map((entry) => entry.id),
  );

  const loadMore = (key: string, total: number) => {
    const limit = limitOf(key);
    if (total <= limit) return null;
    return (
      <tr
        key={`more:${key}`}
        className={classes.loadMoreRow}
        data-row-group={key || undefined}
      >
        <td className={classes.gutterCell} />
        <td colSpan={columns.length + (db.view.showRowNumbers ? 1 : 0)}>
          <UnstyledButton
            className={classes.loadMore}
            onClick={() =>
              setLimits((current) => ({ ...current, [key]: limit + PAGE_SIZE }))
            }
          >
            {t("Load more ({{count}} remaining)", { count: total - limit })}
          </UnstyledButton>
        </td>
      </tr>
    );
  };

  const addColumn = () => {
    let id = "";
    db.apply((tr, pos) => {
      id = addDatabaseColumn(tr, pos, { name: t("Text"), type: "text" });
    });
    if (id) setTimeout(() => setMenuColumnId(id), 0);
  };

  return (
    <div className={classes.tableView}>
      <ScrollArea
        ref={containerRef}
        viewportRef={viewportRef}
        scrollbars="x"
        type="auto"
        className={classes.tableScroll}
        styles={{
          content: { display: "table" },
          // Keep the track below the rows and outside the row controls.
          scrollbar: {
            position: "static",
            marginLeft: "var(--db-gutter)",
            paddingInline: 0,
          },
        }}
        tabIndex={0}
        data-db-focus
        data-row-height={db.view.rowHeight}
        style={
          {
            "--db-gutter": `${GUTTER_WIDTH}px`,
            "--db-add-column": `${addColumnWidth}px`,
          } as CSSProperties
        }
        onKeyDown={onKeyDown}
        onBlur={(event) => {
          if (
            !editing &&
            !event.currentTarget.contains(event.relatedTarget as Node)
          )
            select(null);
        }}
      >
        <textarea
          ref={sinkRef}
          className={classes.clipboardSink}
          tabIndex={-1}
          aria-hidden
          readOnly={!db.editable}
          onPaste={(event) => {
            event.preventDefault();
            event.stopPropagation();
            paste(event.clipboardData.getData("text/plain"));
            focusGrid();
          }}
        />
        <div
          className={classes.tableBlock}
          data-align={db.view.align}
          style={{ width: tableWidth + addColumnWidth }}
        >
          <div className={classes.tableFrame}>
            <table
              ref={tableRef}
              className={classes.table}
              style={{ width: tableWidth }}
            >
              <DatabaseTableHeader
                db={db}
                columns={columns}
                liveWidths={liveWidths}
                setLiveWidths={setLiveWidths}
                menuColumnId={menuColumnId}
                setMenuColumnId={(id) => {
                  setMenuColumnId(id);
                  if (!id) focusGrid();
                }}
                selectedColumnId={
                  selection?.rowId === HEADER_ROW ? selection.columnId : null
                }
                draggingColumnId={columnDrag.dragging}
                onColumnPointerDown={(event, column) =>
                  columnDrag.onPointerDown(
                    event,
                    column.id,
                    event.currentTarget.closest("th"),
                  )
                }
              />
              <tbody>
                {grouping
                  ? (() => {
                      let number = 0;
                      const sorted = db.view.sorts.length > 0;
                      return grouping.groups.flatMap((group, groupIndex) => {
                        const open = !collapsed.has(group.key);
                        const visibleRows = open
                          ? group.rows.slice(0, limitOf(group.key))
                          : [];
                        let position = 0;
                        const entries = visibleRows.map((row) => {
                          const draggedHere =
                            rowDrag.dragging?.rowId === row.id &&
                            rowDrag.dragging.groupKey === group.key;
                          return {
                            row,
                            position: draggedHere ? -1 : position++,
                          };
                        });
                        const target =
                          rowDrop?.groupKey === group.key ? rowDrop : null;
                        return [
                          <DatabaseTableGroupRow
                            key={`group:${group.key}`}
                            db={db}
                            column={grouping.column}
                            group={group}
                            span={
                              columns.length + (db.view.showRowNumbers ? 1 : 0)
                            }
                            collapsed={!open}
                            dropTarget={!!target}
                            dragging={groupDrag.dragging === group.key}
                            dropBefore={groupDrop === groupIndex}
                            dropAfter={
                              groupDrop === grouping.groups.length &&
                              groupIndex === grouping.groups.length - 1
                            }
                            onToggle={() => toggleGroup(group.key)}
                            onGripPointerDown={(event) =>
                              groupDrag.onPointerDown(
                                event,
                                group.key,
                                event.currentTarget.closest("tr"),
                              )
                            }
                            onAdd={() => addRowToGroup(group)}
                          />,
                          ...entries.map(({ row, position: rowPosition }) =>
                            renderRow(
                              row,
                              ++number,
                              `${group.key}:${row.id}`,
                              {
                                groupKey: group.key,
                                dropBefore:
                                  !sorted &&
                                  target !== null &&
                                  target.index === rowPosition,
                              },
                            ),
                          ),
                          ...(open &&
                          !sorted &&
                          target &&
                          visibleRows.length > 0 &&
                          target.index >= position
                            ? [
                                <tr
                                  key={`drop:${group.key}`}
                                  className={classes.rowDropEndRow}
                                  aria-hidden="true"
                                >
                                  <td className={classes.gutterCell} />
                                  <td
                                    colSpan={
                                      columns.length +
                                      (db.view.showRowNumbers ? 1 : 0)
                                    }
                                  />
                                </tr>,
                              ]
                            : []),
                          open && loadMore(group.key, group.rows.length),
                        ];
                      });
                    })()
                  : [
                      ...rows.map((row, index) =>
                        renderRow(row, index + 1, row.id, {
                          groupKey: null,
                          dropBefore:
                            rowDrop?.groupKey === null &&
                            rowDrop.index === index,
                        }),
                      ),
                      loadMore("", ordered.length),
                    ]}
              </tbody>
            </table>
            {db.editable && (
              <UnstyledButton
                className={classes.addColumnStrip}
                style={{ width: ADD_COLUMN_WIDTH }}
                aria-label={t("Add column")}
                title={t("Add column")}
                onClick={addColumn}
              >
                <IconPlus size={14} />
              </UnstyledButton>
            )}
          </div>
          {rowDrop?.groupKey === null && rowDrop.index >= rows.length && (
            <div className={classes.rowDropEnd} style={{ width: dataWidth }} />
          )}
          {columnDrop !== null && (
            <div
              className={classes.columnDrop}
              style={{
                left: columnDropLeft(columnDrop),
                height: tableRef.current?.offsetHeight,
              }}
            />
          )}
          {db.editable && (
            <UnstyledButton
              className={classes.newRowStrip}
              style={{ width: dataWidth }}
              aria-label={t("New row")}
              title={t("New row")}
              onClick={() => addRow()}
            >
              <IconPlus size={14} />
            </UnstyledButton>
          )}
        </div>
      </ScrollArea>
      {multiCell && db.editable && !editing && (
        <DatabaseRangeBar
          anchor={tableRef.current}
          count={rangeRows.length * rangeColumns.length}
          align={rangeAlign}
          canDeleteColumns={canDeleteRangeColumns}
          actions={{
            onAlign: (align) =>
              setCellsAlign(rangeRows, rangeColumns, align),
            onClearContents: () => {
              clearRange();
              focusGrid();
            },
            onDeleteRows: deleteRangeRows,
            onDeleteColumns: deleteRangeColumns,
            onCancel: () => {
              select(null);
              focusGrid();
            },
          }}
        />
      )}
      {rowActionsVisible && selectedRow && selectedColumn && (
        <DatabaseRowActionBar
          anchor={tableRef.current}
          align={selectedCellAlign}
          canAddColumnLeft={selectedColumn.id !== db.columns[0]?.id}
          canDeleteColumn={selectedColumn.id !== db.columns[0]?.id}
          canMoveUp={selectedMoveState.canMoveUp}
          canMoveDown={selectedMoveState.canMoveDown}
          moveBlocked={moveBlocked}
          actions={{
            onAlign: (align) =>
              setCellsAlign([selectedRow], [selectedColumn], align),
            onClearCell: () => clearCell(selectedRow.id, selectedColumn.id),
            onAddColumnLeft: () =>
              addColumnRelative(selectedColumn.id, "left"),
            onAddColumnRight: () =>
              addColumnRelative(selectedColumn.id, "right"),
            onDeleteColumn: () => deleteColumnById(selectedColumn.id),
            onInsertAbove: () =>
              insertRowNear(selectedRow.id, selectedGroupKey, "above"),
            onInsertBelow: () =>
              insertRowNear(selectedRow.id, selectedGroupKey, "below"),
            onMoveUp: () =>
              moveRowBy(selectedRow.id, selectedGroupKey, "up"),
            onMoveDown: () =>
              moveRowBy(selectedRow.id, selectedGroupKey, "down"),
            onDeleteRow: () => deleteRowById(selectedRow.id),
            onExpandDetails: () => db.openRow(selectedRow.id),
          }}
        />
      )}
    </div>
  );
}
