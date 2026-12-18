import { act, render, renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { type ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { asideStateAtom } from "@/components/layouts/global/hooks/atoms/sidebar-atom";
import { useCommentDeepLink } from "@/features/comment/hooks/use-comment-deep-link";
import { currentUserAtom } from "@/features/user/atoms/current-user-atom";
import type { ICurrentUser } from "@/features/user/types/user.types";
import { useInitialPageAside } from "./use-initial-page-aside";

vi.mock("@/features/comment/queries/comment-query", () => ({
  useCommentsQuery: () => ({ data: { items: [{ id: "thread-1" }] } }),
}));

afterEach(() => localStorage.removeItem("currentUser"));

function setup(preference?: boolean) {
  const store = createStore();
  function setPreference(value?: boolean) {
    store.set(currentUserAtom, {
      user: {
        id: "user-1",
        settings: { preferences: { openPageTocByDefault: value } },
      },
    } as ICurrentUser);
  }
  setPreference(preference);
  return {
    store,
    setPreference,
    state: () => store.get(asideStateAtom),
    wrapper: ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    ),
  };
}

it.each([undefined, false])(
  "keeps the aside closed with preference %s",
  (preference) => {
    const { state, wrapper } = setup(preference);
    renderHook(() => useInitialPageAside("page-1", false), { wrapper });
    expect(state()).toEqual({ tab: "", isAsideOpen: false });
  },
);

it("opens the contents without moving focus, only when entering a page", () => {
  const { store, state, setPreference, wrapper } = setup(true);
  const { rerender } = renderHook(
    ({ pageId }) => useInitialPageAside(pageId, false),
    {
      initialProps: { pageId: "page-1" },
      wrapper,
    },
  );
  const toc = { tab: "toc", isAsideOpen: true, focusOnOpen: false };
  expect(state()).toEqual(toc);

  act(() => store.set(asideStateAtom, { ...toc, isAsideOpen: false }));
  rerender({ pageId: "page-1" });
  expect(state().isAsideOpen).toBe(false);

  act(() => {
    store.set(asideStateAtom, { tab: "comments", isAsideOpen: true });
    setPreference(false);
  });
  expect(state()).toEqual({ tab: "comments", isAsideOpen: true });

  act(() => setPreference(true));
  rerender({ pageId: "page-2" });
  expect(state()).toEqual(toc);
});

it("does not auto-open for embedded or not-yet-loaded pages", () => {
  const { state, wrapper } = setup(true);
  renderHook(() => useInitialPageAside("page-1", true), { wrapper });
  expect(state().isAsideOpen).toBe(false);
  renderHook(() => useInitialPageAside(undefined, false), { wrapper });
  expect(state().isAsideOpen).toBe(false);
});

it("lets an explicit comment link open the Comments tab instead", () => {
  const { store, state } = setup(true);
  function Page() {
    useInitialPageAside("page-1", false);
    useCommentDeepLink("page-1");
    return null;
  }
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={["/s/space/p/page?commentId=thread-1"]}>
        <Page />
      </MemoryRouter>
    </Provider>,
  );
  expect(state()).toEqual({ tab: "comments", isAsideOpen: true });
});
