import { MantineProvider } from "@mantine/core";
import { act, render, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { desktopSidebarAtom } from "@/components/layouts/global/hooks/atoms/sidebar-atom";
import { openTreeNodesAtom } from "../atoms/open-tree-nodes-atom";
import { sidebarFindSourceAtom } from "../atoms/sidebar-find-atoms";
import { treeDataAtom } from "../atoms/tree-data-atom";
import type { SpaceTreeNode } from "../types";
import SpaceTree from "./space-tree";

const fixtures = vi.hoisted(() => ({
  pages: { pages: [{ items: [] }] },
  scrollToIndex: vi.fn(),
  fetchChildren: vi.fn(),
}));

vi.mock("react-i18next", () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock("@/lib", () => ({ extractPageSlugId: (slug: string) => slug }));
vi.mock("@/features/page/queries/page-query.ts", () => ({
  useGetRootSidebarPagesQuery: () => ({ data: fixtures.pages }),
  usePageQuery: () => ({}),
  fetchAllAncestorChildren: fixtures.fetchChildren,
}));
vi.mock("@/features/page/services/page-service.ts", () => ({
  getPageBreadcrumbs: vi.fn(),
}));
vi.mock("../hooks/use-tree-mutation.ts", () => ({
  useTreeMutation: () => ({ handleMove: vi.fn() }),
}));
vi.mock("./space-tree-row", () => ({ SpaceTreeRow: () => null }));
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: () => ({
    getVirtualItems: () => [], // No rows have mounted in the viewport.
    getTotalSize: () => 0,
    scrollToIndex: fixtures.scrollToIndex,
  }),
}));

afterEach(() => vi.unstubAllGlobals());

function node(id: string, children?: SpaceTreeNode[]): SpaceTreeNode {
  return {
    id,
    name: id,
    slugId: id,
    spaceId: "space",
    position: id,
    parentPageId: null,
    hasChildren: !!children?.length,
    children,
  };
}

it("only publishes expanded rows in an open sidebar and scrolls to unmounted matches", async () => {
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: true,
    media,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const store = createStore();
  store.set(desktopSidebarAtom, true);
  store.set(treeDataAtom, [
    node("root", [node("nested", [node("hidden")]), node("offscreen")]),
    { ...node("other"), spaceId: "other-space" },
  ]);
  store.set(openTreeNodesAtom, { root: true });

  render(
    <MantineProvider env="test">
      <Provider store={store}>
        <MemoryRouter initialEntries={["/s/test/p/doc"]}>
          <Routes>
            <Route
              path="/s/:spaceSlug/p/:pageSlug"
              element={<SpaceTree spaceId="space" readOnly />}
            />
          </Routes>
        </MemoryRouter>
      </Provider>
    </MantineProvider>,
  );

  const readPages = () => store.get(sidebarFindSourceAtom)?.pages;
  await waitFor(() =>
    expect(readPages()?.map(({ id }) => id)).toEqual([
      "root",
      "nested",
      "offscreen",
    ]),
  );
  store.get(sidebarFindSourceAtom)?.scrollTo("offscreen");
  expect(fixtures.scrollToIndex).toHaveBeenCalledWith(2, { align: "auto" });
  expect(fixtures.fetchChildren).not.toHaveBeenCalled();

  act(() => store.set(openTreeNodesAtom, {}));
  expect(readPages()).toEqual([{ id: "root", label: "root" }]);
  act(() => store.set(desktopSidebarAtom, false));
  expect(store.get(sidebarFindSourceAtom)).toBeNull();
});
