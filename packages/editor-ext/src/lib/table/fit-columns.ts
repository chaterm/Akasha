import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { TableMap } from "@tiptap/pm/tables";

const MIN_WIDTH = 88;
const SOFT_MAX_WIDTH = 320;
const MAX_SAMPLE_ROWS = 48;
const CELL_PADDING = 16;
export const NESTED_TABLE_HORIZONTAL_GUTTER = 8;

export type TextMeasure = (text: string, header: boolean) => number;

export interface FitTableColumnsOptions {
  measure: TextMeasure;
  availableWidth: number;
  skipTablesWithExplicitWidths?: boolean;
}

function estimatedTextWidth(text: string, size: number): number {
  return [...text].reduce(
    (width, char) =>
      width + (char.codePointAt(0)! > 0xff ? size : size * 0.55),
    0,
  );
}

export function createTextMeasure(element?: HTMLElement | null): TextMeasure {
  const win = element?.ownerDocument?.defaultView;
  const style = win && element ? win.getComputedStyle(element) : undefined;
  const size = parseFloat(style?.fontSize || "") || 16;
  const canvas =
    win?.CanvasRenderingContext2D && element
      ? element.ownerDocument.createElement("canvas").getContext("2d")
      : null;
  if (!canvas) {
    return (text) => estimatedTextWidth(text, size);
  }
  const family = style?.fontFamily || "sans-serif";
  return (text, header) => {
    canvas.font = `${header ? "bold" : style?.fontWeight || "normal"} ${size}px ${family}`;
    return canvas.measureText(text).width;
  };
}

function tableWidth(table: PMNode): number {
  const row = table.firstChild;
  if (!row) return 0;
  let total = 0;
  row.forEach((cell) => {
    const widths = cell.attrs.colwidth;
    if (!Array.isArray(widths)) return;
    for (const width of widths) {
      if (Number.isFinite(width) && width > 0) total += width;
    }
  });
  return total;
}

function measureCell(
  cell: PMNode,
  measure: TextMeasure,
  header: boolean,
  limit: number,
) {
  let width = 0;
  cell.descendants((block) => {
    if (width >= limit) return false;
    if (block.type.spec.tableRole === "table") {
      const nestedWidth = tableWidth(block);
      if (nestedWidth > 0) {
        width = Math.max(
          width,
          nestedWidth + NESTED_TABLE_HORIZONTAL_GUTTER * 2,
        );
        return false;
      }
      return true;
    }
    if (!block.isTextblock) return true;
    const text = block.textBetween(0, block.content.size, "", (leaf) =>
      leaf.type.name === "hardBreak" ? "\n" : leaf.textContent,
    );
    for (const line of text.split("\n")) {
      const sample = line.trim().slice(0, 512);
      let pixels = measure(sample, header);
      const softTextWidth = SOFT_MAX_WIDTH - CELL_PADDING;
      if (pixels > softTextWidth) {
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

function fitCells(table: PMNode, availableWidth: number, measure: TextMeasure) {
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

function fitCellContents(
  node: PMNode,
  options: FitTableColumnsOptions,
): PMNode {
  let changed = false;
  const rows: PMNode[] = [];
  node.forEach((row) => {
    let rowChanged = false;
    const cells: PMNode[] = [];
    row.forEach((cell) => {
      const content = fitFragment(cell.content, options);
      const fittedCell = content === cell.content ? cell : cell.copy(content);
      if (fittedCell !== cell) rowChanged = true;
      cells.push(fittedCell);
    });
    const fittedRow = rowChanged ? row.copy(Fragment.fromArray(cells)) : row;
    if (fittedRow !== row) changed = true;
    rows.push(fittedRow);
  });
  return changed ? node.copy(Fragment.fromArray(rows)) : node;
}

function fitTable(node: PMNode, options: FitTableColumnsOptions): PMNode {
  const withFittedCells = fitCellContents(node, {
    ...options,
    availableWidth: 0,
  });
  if (withFittedCells.attrs.contentFitColumns === undefined) {
    return withFittedCells;
  }
  const skipExplicit = options.skipTablesWithExplicitWidths ?? true;
  if (skipExplicit && hasExplicitWidths(withFittedCells)) {
    return withFittedCells;
  }
  const cells = fitCells(
    withFittedCells,
    options.availableWidth,
    options.measure,
  );
  if (!cells.size) return withFittedCells;
  const rows: PMNode[] = [];
  withFittedCells.forEach((row, rowOffset) => {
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
  return withFittedCells.type.create(
    { ...withFittedCells.attrs, contentFitColumns: true },
    rows,
    withFittedCells.marks,
  );
}

function fitNode(node: PMNode, options: FitTableColumnsOptions): PMNode {
  if (node.type.spec.tableRole === "table") return fitTable(node, options);
  if (node.isLeaf) return node;
  const fitted = fitFragment(node.content, options);
  return fitted === node.content ? node : node.copy(fitted);
}

function fitFragment(
  content: Fragment,
  options: FitTableColumnsOptions,
): Fragment {
  let changed = false;
  const nodes: PMNode[] = [];
  content.forEach((node) => {
    const fitted = fitNode(node, options);
    changed ||= fitted !== node;
    nodes.push(fitted);
  });
  return changed ? Fragment.fromArray(nodes) : content;
}

export function fitTableColumnsInFragment(
  content: Fragment,
  options: FitTableColumnsOptions,
): Fragment {
  return fitFragment(content, options);
}

export function fitTableColumnsInNode(
  node: PMNode,
  options: FitTableColumnsOptions,
): PMNode {
  return fitNode(node, options);
}
