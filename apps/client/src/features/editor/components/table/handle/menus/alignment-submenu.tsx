import React from "react";
import type { Editor } from "@tiptap/react";
import { TextAlignmentSubmenu } from "@/features/editor/components/common/text-alignment-submenu";

interface AlignmentSubmenuProps {
  editor: Editor;
}

export const AlignmentSubmenu = React.memo(function AlignmentSubmenu({
  editor,
}: AlignmentSubmenuProps) {
  return (
    <TextAlignmentSubmenu
      onChange={(align) =>
        editor.chain().focus().setTextAlign(align).run()
      }
    />
  );
});
