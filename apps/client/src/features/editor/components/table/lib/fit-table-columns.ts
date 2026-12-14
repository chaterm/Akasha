import type { Editor } from "@tiptap/core";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { TableMap } from "@tiptap/pm/tables";

const MIN_WIDTH = 88;
const SOFT_MAX_WIDTH = 320;
const MAX_SAMPLE_ROWS = 48;
const CELL_PADDING = 16;

type MeasureText = (text: string, header: boolean) => number;

function createTextMeasure(element: HTMLElement): MeasureText {
  const win = element.ownerDocument.defaultView;
  const style = win?.getComputedStyle(element);
  const size = parseFloat(style?.fontSize || "") || 16;
  // Canvas is not available in all environments (e.g. jsdom).
  const canvas = win?.CanvasRenderingContext2D
    ? element.ownerDocument.createElement("canvas").getContext("2d")
    : null;
  if (!canvas) {
    return (text) =>
      [...text].reduce(
        (width, char) =>
          width + (char.codePointAt(0)! > 0xff ? size : size * 0.55),
        0,
      );
  }
  const family = style?.fontFamily || "sans-serif";
  return (text, header) => {
    canvas.font = `${header ? "bold" : style?.fontWeight || "normal"} ${size}px ${family}`;
    return canvas.measureText(text).width;
  };
}

function measureCell(
  cell: PMNode,
  measure: MeasureText,
  header: boolean,
  limit: number,
) {
  let width = 0;
  cell.descendants((block) => {
    if (width >= limit) return false;
    if (!block.isTextblock) return true;
    const text = block.textBetween(0, block.content.size, "", (leaf) =>
      leaf.type.name === "hardBreak" ? "\n" : leaf.textContent,
    );
    for (const line of text.split("\n")) {
      const sample = line.trim().slice(0, 512);
      let pixels = measure(sample, header);
      const softTextWidth = SOFT_MAX_WIDTH - CELL_PADDING;
      if (pixels > softTextWidth) {
        // A long URL can wrap; only prose can justify giving this line extra room.
        const prose = sample.replace(/(?:https?:\/\/|www\.)\S+/gi, "");
        if (prose !== sample) {
          pixels = Math.max(softTextWidth, measure(prose, header));
        }
      }
      width = Math.max(width, pixels);
      if (width >= limit) break;
    }
    return false;
  });
  return Math.min(width, limit);
}

function distributeWidths(base: number[], target: number[], budget: number) {
  const baseTotal = base.reduce((sum, width) => sum + width, 0);
  if (budget <= baseTotal) return base;
  const targetTotal = target.reduce((sum, width) => sum + width, 0);
  if (budget >= targetTotal) return target;

  // Share only the growth above the base, rounding cumulatively to stay in budget.
  const available = budget - baseTotal;
  const totalDemand = targetTotal - baseTotal;
  let demand = 0;
  let assigned = 0;
  return base.map((width, column) => {
    demand += target[column] - width;
    const next = Math.floor((demand * available) / totalDemand);
    const result = width + next - assigned;
    assigned = next;
    return result;
  });
}

function fitWidths(
  capped: number[],
  desired: number[],
  availableWidth: number,
) {
  if (availableWidth <= 0) return capped;
  const budget = Math.floor(availableWidth);
  if (capped.reduce((sum, width) => sum + width, 0) > budget) {
    return distributeWidths(
      capped.map(() => MIN_WIDTH),
      capped,
      budget,
    );
  }
  return distributeWidths(capped, desired, budget);
}

function fitCells(table: PMNode, availableWidth: number, measure: MeasureText) {
  const { map, width, height } = TableMap.get(table);
  const nodes = new Map<number, PMNode>();
  table.forEach((row, rowOffset) => {
    row.forEach((cell, cellOffset) =>
      nodes.set(rowOffset + 1 + cellOffset, cell),
    );
  });
  const samples: number[][] = Array.from({ length: width }, () => []);
  const headers = Array<number>(width).fill(0);
  const seen = new Set<number>();
  // No single column can use the space reserved for the others' minimum widths.
  const measureLimit = Math.max(
    SOFT_MAX_WIDTH,
    availableWidth - (width - 1) * MIN_WIDTH,
  );
  const rowCount = Math.min(height, MAX_SAMPLE_ROWS);
  for (let sample = 0; sample < rowCount; sample++) {
    const row =
      rowCount === 1 ? 0 : Math.round((sample * (height - 1)) / (rowCount - 1));
    for (let column = 0; column < width; column++) {
      const pos = map[row * width + column];
      if (!pos || seen.has(pos)) continue;
      seen.add(pos);
      const cell = nodes.get(pos);
      // Merged cells have several columns to fit their text; don't size one column from them.
      if (!cell || cell.attrs.colspan !== 1) continue;
      const header = cell.type.spec.tableRole === "header_cell";
      const pixels = measureCell(cell, measure, header, measureLimit);
      if (header) headers[column] = Math.max(headers[column], pixels);
      else if (pixels > 0) samples[column].push(pixels);
    }
  }

  const capped: number[] = [];
  const desired = samples.map((values, column) => {
    values.sort((a, b) => a - b);
    const typical = values[Math.ceil(values.length * 0.8) - 1] ?? 0;
    const initial = Math.ceil(
      Math.max(headers[column], typical) + CELL_PADDING,
    );
    const baseline = Math.max(MIN_WIDTH, Math.min(SOFT_MAX_WIDTH, initial));
    capped.push(baseline);

    // On small multi-row tables the percentile can pick the single longest cell.
    // Let extra width follow repeated demand rather than that lone outlier.
    const repeated =
      values.length > 1
        ? Math.min(typical, values[values.length - 2])
        : typical;
    return Math.max(
      baseline,
      Math.ceil(Math.max(headers[column], repeated) + CELL_PADDING),
    );
  });
  const widths = fitWidths(capped, desired, availableWidth);
  const cells = new Map<number, { cell: PMNode; colwidth: number[] }>();
  map.forEach((pos, index) => {
    if (!pos || cells.has(pos)) return;
    const cell = nodes.get(pos);
    if (!cell) return;
    const column = index % width;
    cells.set(pos, {
      cell,
      colwidth: widths.slice(column, column + cell.attrs.colspan),
    });
  });
  return cells;
}

function hasExplicitWidths(table: PMNode): boolean {
  for (let row = 0; row < table.childCount; row++) {
    const children = table.child(row);
    for (let column = 0; column < children.childCount; column++) {
      const widths: number[] | null = children.child(column).attrs.colwidth;
      if (widths?.some((width) => Number.isFinite(width) && width > 0))
        return true;
    }
  }
  return false;
}

function contentWidth(element: HTMLElement) {
  const style = element.ownerDocument.defaultView?.getComputedStyle(element);
  const padding =
    (parseFloat(style?.paddingLeft || "") || 0) +
    (parseFloat(style?.paddingRight || "") || 0);
  // Allow for the collapsed outer table border.
  return Math.max(0, element.clientWidth - padding - 1);
}

export function fitPastedTableColumns(
  fragment: Fragment,
  editorDom: HTMLElement,
): Fragment {
  let measure: MeasureText | undefined;
  let availableWidth = 0;

  function fitNode(node: PMNode): PMNode {
    if (node.type.spec.tableRole === "table") {
      if (node.attrs.contentFitColumns === undefined || hasExplicitWidths(node))
        return node;
      if (!measure) {
        measure = createTextMeasure(editorDom);
        availableWidth = contentWidth(editorDom);
      }
      const cells = fitCells(node, availableWidth, measure);
      if (!cells.size) return node;
      const rows: PMNode[] = [];
      node.forEach((row, rowOffset) => {
        const children: PMNode[] = [];
        row.forEach((cell, cellOffset) => {
          const colwidth = cells.get(rowOffset + 1 + cellOffset)?.colwidth;
          children.push(
            colwidth
              ? cell.type.create(
                  { ...cell.attrs, colwidth },
                  cell.content,
                  cell.marks,
                )
              : cell,
          );
        });
        rows.push(row.copy(Fragment.fromArray(children)));
      });
      return node.type.create(
        { ...node.attrs, contentFitColumns: true },
        rows,
        node.marks,
      );
    }
    if (node.isLeaf) return node;
    const fitted = fitFragment(node.content);
    return fitted === node.content ? node : node.copy(fitted);
  }

  function fitFragment(content: Fragment): Fragment {
    let changed = false;
    const nodes: PMNode[] = [];
    content.forEach((node) => {
      const fitted = fitNode(node);
      changed ||= fitted !== node;
      nodes.push(fitted);
    });
    return changed ? Fragment.fromArray(nodes) : content;
  }

  return fitFragment(fragment);
}

export function fitExistingTableColumns(
  editor: Editor,
  tablePos: number,
): boolean {
  if (!editor.isEditable) return false;
  const { state, view } = editor;
  const table = state.doc.nodeAt(tablePos);
  const wrapper = view.nodeDOM(tablePos);
  if (
    table?.type.spec.tableRole !== "table" ||
    !(wrapper instanceof HTMLElement)
  )
    return false;
  const cells = fitCells(
    table,
    contentWidth(wrapper),
    createTextMeasure(view.dom),
  );
  if (!cells.size) return false;

  const tr = state.tr;
  if (!table.attrs.contentFitColumns) {
    tr.setNodeAttribute(tablePos, "contentFitColumns", true);
  }
  for (const [offset, { cell, colwidth }] of cells) {
    const pos = tablePos + 1 + offset;
    const previous: number[] | null = cell.attrs.colwidth;
    if (
      previous?.length === colwidth.length &&
      previous.every((w, i) => w === colwidth[i])
    )
      continue;
    tr.setNodeAttribute(pos, "colwidth", colwidth);
  }
  if (tr.docChanged) view.dispatch(tr);
  return true;
}
