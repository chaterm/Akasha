import { useCallback, useRef } from "react";
import type { Editor } from "@tiptap/react";
import { createTableToolbarVirtualElement } from "./table-toolbar-position";
import { useDatabaseFocus } from "./use-database-focus";
import { useMainContentResize } from "./use-main-content-resize";

export const TABLE_BUBBLE_MENU_OPTIONS = {
  placement: "bottom" as const,
  offset: {
    mainAxis: 0,
  },
  flip: false,
  shift: {
    padding: 8,
    mainAxis: false,
    crossAxis: true,
  },
};

export function activeElementInDatabase(): boolean {
  const active = document.activeElement;
  return (
    active instanceof HTMLElement &&
    !!active.closest("[data-db-focus], [data-database-id]")
  );
}

export function useTableBubbleMenu(editor: Editor, pluginKey: string) {
  const toolbarRef = useRef<HTMLElement | null>(null);
  const databaseFocused = useDatabaseFocus(editor);
  useMainContentResize(editor, pluginKey);

  const getReferencedVirtualElement = useCallback(
    () => createTableToolbarVirtualElement(editor, () => toolbarRef.current),
    [editor],
  );

  const setToolbarRef = useCallback((element: HTMLElement | null) => {
    if (element) element.style.zIndex = "99";
    toolbarRef.current = element;
  }, []);

  return {
    databaseFocused,
    getReferencedVirtualElement,
    setToolbarRef,
  };
}
