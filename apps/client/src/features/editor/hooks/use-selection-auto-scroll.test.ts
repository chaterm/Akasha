import type { Editor } from "@tiptap/react";
import { act, fireEvent, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  selectionScrollSpeed,
  useSelectionAutoScroll,
} from "./use-selection-auto-scroll";
import { MAX_SPEED_PX_PER_SECOND } from "@/features/editor/utils/auto-scroll";

const TOP = 0;
const BOTTOM = 1000;

describe("selectionScrollSpeed", () => {
  it("stays still away from the edges", () => {
    expect(selectionScrollSpeed(500, TOP, BOTTOM)).toBe(0);
    expect(selectionScrollSpeed(300, TOP, BOTTOM)).toBe(0);
  });

  it("scrolls down near the bottom edge and up near the top edge", () => {
    expect(selectionScrollSpeed(980, TOP, BOTTOM)).toBeGreaterThan(0);
    expect(selectionScrollSpeed(20, TOP, BOTTOM)).toBeLessThan(0);
  });

  it("accelerates as the pointer approaches the edge", () => {
    const far = selectionScrollSpeed(910, TOP, BOTTOM);
    const near = selectionScrollSpeed(960, TOP, BOTTOM);
    const edge = selectionScrollSpeed(995, TOP, BOTTOM);
    expect(near).toBeGreaterThan(far);
    expect(edge).toBeGreaterThan(near);
    expect(edge).toBeLessThanOrEqual(MAX_SPEED_PX_PER_SECOND);
  });

  it("jumps to the document boundary at and past the edges", () => {
    expect(selectionScrollSpeed(TOP, TOP, BOTTOM)).toBe(-Infinity);
    expect(selectionScrollSpeed(-40, TOP, BOTTOM)).toBe(-Infinity);
    expect(selectionScrollSpeed(BOTTOM, TOP, BOTTOM)).toBe(Infinity);
    expect(selectionScrollSpeed(BOTTOM + 120, TOP, BOTTOM)).toBe(Infinity);
  });

  it("respects a nested scroll container", () => {
    expect(selectionScrollSpeed(500, 200, 800)).toBe(0);
    expect(selectionScrollSpeed(790, 200, 800)).toBeGreaterThan(0);
    expect(selectionScrollSpeed(210, 200, 800)).toBeLessThan(0);
  });
});

function setupEditor(selectionEmpty = true) {
  const root = document.createElement("div");
  root.setAttribute("contenteditable", "true");
  const paragraph = document.createElement("p");
  paragraph.textContent = "text";
  root.appendChild(paragraph);
  document.body.appendChild(root);
  const editor = {
    view: {
      dom: root,
      editable: true,
      dragging: null,
      state: { selection: { empty: selectionEmpty } },
      posAtCoords: vi.fn(() => null),
      dispatch: vi.fn(),
    },
  } as unknown as Editor;
  return { root, paragraph, editor };
}

describe("useSelectionAutoScroll", () => {
  it("does not scroll while the mouse is only pressed or held", () => {
    const { root, paragraph, editor } = setupEditor();
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation(() => 1);
    const { unmount } = renderHook(() => useSelectionAutoScroll(editor));

    fireEvent.mouseDown(paragraph, { button: 0, clientX: 20, clientY: 20 });
    fireEvent.mouseMove(document, { clientX: 21, clientY: 21 });
    expect(raf).not.toHaveBeenCalled();
    fireEvent.mouseUp(document);

    unmount();
    raf.mockRestore();
    root.remove();
  });

  it("ignores drags that start inside non-editable node views", () => {
    const { root, editor } = setupEditor();
    const block = document.createElement("div");
    block.setAttribute("contenteditable", "false");
    const child = document.createElement("span");
    block.appendChild(child);
    root.appendChild(block);
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation(() => 1);
    const { unmount } = renderHook(() => useSelectionAutoScroll(editor));

    fireEvent.mouseDown(child, { button: 0, clientX: 20, clientY: 20 });
    fireEvent.mouseMove(document, { clientX: 20, clientY: 760 });
    expect(raf).not.toHaveBeenCalled();
    fireEvent.mouseUp(document);

    unmount();
    raf.mockRestore();
    root.remove();
  });

  it("auto-scrolls while dragging a non-empty selection near the edge", () => {
    const { root, paragraph, editor } = setupEditor(false);
    const frames: FrameRequestCallback[] = [];
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => {
        frames.push(callback);
        return frames.length;
      });
    const cancel = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation(() => {});
    const { unmount } = renderHook(() => useSelectionAutoScroll(editor));

    fireEvent.mouseDown(paragraph, { button: 0, clientX: 20, clientY: 500 });
    fireEvent.mouseMove(document, { clientX: 20, clientY: 760 });
    expect(frames.length).toBeGreaterThan(0);
    act(() => frames.shift()!(1000));
    expect(document.documentElement.scrollTop).toBeGreaterThan(0);
    fireEvent.mouseUp(document);

    unmount();
    document.documentElement.scrollTop = 0;
    raf.mockRestore();
    cancel.mockRestore();
    root.remove();
  });
});
