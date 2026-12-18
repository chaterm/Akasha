import { useMemo } from "react";
import { useAtomValue } from "jotai";
import type { JSONContent } from "@tiptap/core";
import {
  currentVersionId,
  CurrentVersionId,
} from "@/features/page-history/atoms/history-atoms";
import { usePageQuery } from "@/features/page/queries/page-query";
import {
  pageEditorAtom,
  titleEditorAtom,
} from "@/features/editor/atoms/editor-atoms";
import { currentUserAtom } from "@/features/user/atoms/current-user-atom";

export interface CurrentPageVersion {
  id: CurrentVersionId;
  title: string;
  content: JSONContent | string | null;
  updatedAt: string | null;
  author: { id: string; name: string; avatarUrl: string | null } | null;
}

export function useCurrentPageVersion(pageId: string): CurrentPageVersion {
  const pageEditor = useAtomValue(pageEditorAtom);
  const titleEditor = useAtomValue(titleEditorAtom);
  const currentUser = useAtomValue(currentUserAtom);
  const { data: page } = usePageQuery({ pageId });

  return useMemo(() => {
    const editorContent =
      pageEditor && !pageEditor.isDestroyed ? pageEditor.getJSON() : null;
    const title =
      titleEditor && !titleEditor.isDestroyed ? titleEditor.getText() : null;
    const user = currentUser?.user;
    const author = user
      ? { id: user.id, name: user.name, avatarUrl: user.avatarUrl ?? null }
      : page?.lastUpdatedBy
        ? {
            id: page.lastUpdatedBy.id,
            name: page.lastUpdatedBy.name,
            avatarUrl: page.lastUpdatedBy.avatarUrl ?? null,
          }
        : null;

    return {
      id: currentVersionId,
      title: title ?? page?.title ?? "",
      content: editorContent ?? page?.content ?? null,
      updatedAt: page?.updatedAt ? new Date(page.updatedAt).toISOString() : null,
      author,
    };
  }, [pageEditor, titleEditor, currentUser, page]);
}
