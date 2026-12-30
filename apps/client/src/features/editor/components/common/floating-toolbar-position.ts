export const FLOATING_TOOLBAR_GAP = 15;
export const FLOATING_TOOLBAR_MARGIN = 8;
export const FLOATING_TOOLBAR_FALLBACK_HEIGHT = 44;

export function editorToolbarBottom(): number {
  if (typeof document === "undefined") return 0;
  const toolbar = document.querySelector<HTMLElement>(
    '[data-fixed-toolbar="true"]',
  );
  if (!toolbar) return 0;
  const rect = toolbar.getBoundingClientRect();
  return rect.height > 0 ? rect.bottom : 0;
}

export function floatingToolbarTop({
  tableBottom,
  viewHeight,
  toolbarHeight,
  stickyTop = 0,
  gap = FLOATING_TOOLBAR_GAP,
  margin = FLOATING_TOOLBAR_MARGIN,
}: {
  tableBottom: number;
  viewHeight: number;
  toolbarHeight: number;
  stickyTop?: number;
  gap?: number;
  margin?: number;
}) {
  const minTop = Math.max(margin, stickyTop);
  const maxTop = Math.max(minTop, viewHeight - margin - toolbarHeight);
  const top = tableBottom + gap;
  return Math.min(Math.max(top, minTop), maxTop);
}

export function mainContentElement(anchor?: Element | null): HTMLElement | null {
  if (typeof document === "undefined") return null;
  return (
    anchor?.closest<HTMLElement>(".mantine-AppShell-main, .editor-container") ??
    document.querySelector<HTMLElement>(".mantine-AppShell-main") ??
    document.querySelector<HTMLElement>(".editor-container")
  );
}

export function createToolbarVirtualElement({
  anchor,
  getBottom,
  getToolbarHeight,
  alignX = "left",
}: {
  anchor: Element | null;
  getBottom: () => number;
  getToolbarHeight: () => number;
  alignX?: "left" | "center";
}) {
  const getRect = () => {
    const horizontal = mainContentHorizontalSpan(anchor);
    const top = floatingToolbarTop({
      tableBottom: getBottom(),
      viewHeight: window.innerHeight,
      toolbarHeight: getToolbarHeight() || FLOATING_TOOLBAR_FALLBACK_HEIGHT,
      stickyTop: editorToolbarBottom(),
    });
    const x = alignX === "center" ? horizontal.centerX : horizontal.left;
    return {
      x,
      y: top,
      left: horizontal.left,
      right: horizontal.right,
      top,
      bottom: top,
      width: horizontal.width,
      height: 0,
      toJSON: () => ({}),
    } as DOMRect;
  };
  return {
    getBoundingClientRect: getRect,
    getClientRects: () => [getRect()],
  };
}

export function mainContentHorizontalSpan(anchor?: Element | null): {
  left: number;
  right: number;
  width: number;
  centerX: number;
} {
  const container = mainContentElement(anchor);
  const rect = container?.getBoundingClientRect();
  if (rect && rect.width > 0) {
    return {
      left: rect.left,
      right: rect.right,
      width: rect.width,
      centerX: rect.left + rect.width / 2,
    };
  }
  const viewWidth = typeof window !== "undefined" ? window.innerWidth : 0;
  return {
    left: 0,
    right: viewWidth,
    width: viewWidth,
    centerX: viewWidth / 2,
  };
}
