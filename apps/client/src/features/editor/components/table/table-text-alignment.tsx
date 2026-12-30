import React, { FC } from "react";
import type { Editor } from "@tiptap/react";
import { useEditorState } from "@tiptap/react";
import {
  TextAlignPopover,
  type TextAlignValue,
} from "@/features/editor/components/common/text-align-popover";

interface TableTextAlignmentProps {
  editor: Editor | null;
}

export const TableTextAlignment: FC<TableTextAlignmentProps> = ({ editor }) => {
  const editorState = useEditorState({
    editor,
    selector: (ctx) => {
      if (!ctx.editor) {
        return null;
      }

      return {
        isAlignLeft: ctx.editor.isActive({ textAlign: "left" }),
        isAlignCenter: ctx.editor.isActive({ textAlign: "center" }),
        isAlignRight: ctx.editor.isActive({ textAlign: "right" }),
      };
    },
  });

  if (!editor || !editorState) {
    return null;
  }

  const value: TextAlignValue | null = editorState.isAlignLeft
    ? "left"
    : editorState.isAlignCenter
      ? "center"
      : editorState.isAlignRight
        ? "right"
        : null;

  return (
    <TextAlignPopover
      value={value}
      position="bottom"
      onChange={(align) => editor.chain().focus().setTextAlign(align).run()}
    />
  );
};
