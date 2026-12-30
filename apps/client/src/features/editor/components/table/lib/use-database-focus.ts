import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/react";

export function useDatabaseFocus(editor: Editor) {
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.closest("[data-db-focus], [data-database-id]")) {
        setFocused(true);
      } else if (editor.view.dom.contains(target)) {
        setFocused(false);
      }
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [editor]);

  return focused;
}
