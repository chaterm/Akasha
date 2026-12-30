import { useEffect } from "react";
import type { Editor } from "@tiptap/react";
import { mainContentElement } from "@/features/editor/components/common/floating-toolbar-position";

export function useMainContentResize(editor: Editor, pluginKey: string) {
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const container = mainContentElement(editor.view.dom);
    if (!container) return;
    const observer = new ResizeObserver(() => {
      if (editor.isDestroyed) return;
      editor.view.dispatch(
        editor.state.tr.setMeta(pluginKey, "updatePosition"),
      );
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [editor, pluginKey]);
}
