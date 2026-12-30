import { asideStateAtom } from "@/components/layouts/global/hooks/atoms/sidebar-atom";
import { userAtom } from "@/features/user/atoms/current-user-atom";
import { useAtomValue, useSetAtom } from "jotai";
import { useEffect, useRef } from "react";

export function useInitialPageAside(
  pageId: string | undefined,
  embedded: boolean,
) {
  const user = useAtomValue(userAtom);
  const setAsideState = useSetAtom(asideStateAtom);
  const initializedPageId = useRef<string | undefined | null>(null);

  useEffect(() => {
    if (embedded || initializedPageId.current === pageId) return;
    if (pageId && !user) return;

    // Only apply the default when entering a page; respect subsequent manual actions.
    initializedPageId.current = pageId;
    const preferences = user?.settings?.preferences;
    if (pageId && preferences?.openPageCommentsByDefault === true) {
      setAsideState({ tab: "comments", isAsideOpen: true, focusOnOpen: false });
    } else if (pageId && preferences?.openPageTocByDefault === true) {
      setAsideState({ tab: "toc", isAsideOpen: true, focusOnOpen: false });
    } else {
      setAsideState({ tab: "", isAsideOpen: false });
    }
  }, [embedded, pageId, user, setAsideState]);
}
