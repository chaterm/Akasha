import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { PageShareModal } from "./page-share-modal";

const { getSpace, getRestrictionInfo, getPage, checkPageAccess } = vi.hoisted(
  () => ({
    getSpace: vi.fn(),
    getRestrictionInfo: vi.fn(),
    getPage: vi.fn(),
    checkPageAccess: vi.fn(),
  }),
);

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { title: string }) =>
      values ? key.replace("{{title}}", values.title) : key,
  }),
}));
vi.mock("@/lib", () => ({ extractPageSlugId: (slug: string) => slug }));
vi.mock("@/features/page/queries/page-query", () => ({
  usePageQuery: getPage,
}));
vi.mock("@/features/space/queries/space-query", () => ({
  useGetSpaceBySlugQuery: getSpace,
}));
vi.mock("@/ee/page-permission/queries/page-permission-query", () => ({
  usePageRestrictionInfoQuery: getRestrictionInfo,
}));
vi.mock("@/ee/page-permission", () => ({ PagePermissionTab: () => null }));
vi.mock("@/ee/page-permission/services/page-permission-service", () => ({
  checkPageAccess,
}));
vi.mock("@/features/workspace/queries/workspace-query", () => ({
  useWorkspaceMembersQuery: ({ query }: { query: string }) => ({
    data: {
      items:
        query === "zhang@example.com"
          ? [{ id: "user-1", name: "小张", email: "zhang@example.com" }]
          : [],
    },
  }),
}));
vi.mock("@/features/share/queries/share-query", () => ({
  useShareForPageQuery: () => ({}),
}));
vi.mock("@/ee/hooks/use-feature", () => ({ useHasFeature: () => true }));
vi.mock("@/features/user/atoms/current-user-atom", async () => {
  const { atom } = await import("jotai");
  return { workspaceAtom: atom(null) };
});
vi.mock("./publish-tab", () => ({
  PublishTab: ({
    isRestricted,
    spaceSharingDisabled,
  }: {
    isRestricted: boolean;
    spaceSharingDisabled: boolean;
  }) => (
    <div>
      {isRestricted && "Restricted page"}
      {spaceSharingDisabled && "Public sharing is disabled"}
    </div>
  ),
}));

describe("page permissions after a page moves to another space", () => {
  beforeAll(() => {
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  afterAll(() => vi.unstubAllGlobals());
  afterEach(cleanup);

  it.each([
    ["public", null, false, true],
    ["default personal", "owner-1", true, true],
    ["self-created private", "owner-1", false, false],
  ])(
    "uses the actual %s space's permissions and sharing settings",
    async (_, personalOwnerId, isDefaultPersonal, showAccess) => {
      getSpace.mockReset();
      getRestrictionInfo.mockReset();
      getPage.mockReturnValue({
        data: {
          id: "page-1",
          space: { slug: "actual-space" },
          permissions: { hasRestriction: true },
        },
      });
      getSpace.mockImplementation((slug: string) =>
        slug === "actual-space"
          ? {
              data: {
                slug,
                personalOwnerId,
                isDefaultPersonal,
                settings: { sharing: { disabled: true } },
              },
            }
          : {},
      );
      getRestrictionInfo.mockReturnValue({});

      render(
        <MantineProvider>
          <MemoryRouter initialEntries={["/s/old-space/p/page-slug"]}>
            <Routes>
              <Route
                path="/s/:spaceSlug/p/:pageSlug"
                element={<PageShareModal />}
              />
            </Routes>
          </MemoryRouter>
        </MantineProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Permissions" }));

      const publishTab = await screen.findByRole("tab", { name: "Publish" });
      expect(getSpace).toHaveBeenCalledWith("actual-space");
      expect(getSpace).not.toHaveBeenCalledWith("old-space");
      if (showAccess) {
        expect(
          screen.getByRole("tab", { name: "Access", selected: true }),
        ).toBeTruthy();
        expect(getRestrictionInfo).toHaveBeenCalledWith("page-1");
        fireEvent.click(publishTab);
      } else {
        expect(screen.queryByRole("tab", { name: "Access" })).toBeNull();
        expect(publishTab.getAttribute("aria-selected")).toBe("true");
        expect(getRestrictionInfo).not.toHaveBeenCalledWith("page-1");
      }
      const panel = screen.getByRole("tabpanel", { name: "Publish" });
      expect(panel.textContent).toContain("Restricted page");
      expect(panel.textContent).toContain("Public sharing is disabled");
    },
  );

  it.each([false, true])(
    "uses the current edit permission (%s) even when the page details disagree",
    async (canEdit) => {
      getPage.mockReturnValue({
        data: {
          id: "page-1",
          space: { slug: "space" },
          permissions: { canEdit: !canEdit },
        },
      });
      getSpace.mockReturnValue({ data: { slug: "space" } });
      getRestrictionInfo.mockReturnValue({
        data: { userAccess: { canEdit } },
        isSuccess: true,
        fetchStatus: "idle",
      });
      checkPageAccess.mockResolvedValue({
        canAccess: false,
        reason: "page_restrictions",
        restrictedPages: [{ id: "root-1", title: "Root", isAncestor: true }],
      });

      render(
        <QueryClientProvider client={new QueryClient()}>
          <MantineProvider>
            <MemoryRouter>
              <PageShareModal />
            </MemoryRouter>
          </MantineProvider>
        </QueryClientProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Permissions" }));
      await screen.findByRole("tab", { name: "Publish" });

      if (!canEdit) {
        expect(
          screen.queryByRole("tab", { name: "Permission check" }),
        ).toBeNull();
        return;
      }

      fireEvent.click(screen.getByRole("tab", { name: "Permission check" }));
      const input = screen.getByRole("textbox", { name: "Select a user" });
      fireEvent.focus(input);
      fireEvent.click(input);
      fireEvent.change(input, { target: { value: "zhang@example.com" } });
      expect((input as HTMLInputElement).value).toBe("zhang@example.com");
      const email = await screen.findByText("zhang@example.com");
      const option = email.closest('[role="option"]');
      expect(email.previousElementSibling?.textContent).toBe("小张");
      expect(
        option.closest("[data-position]")?.getAttribute("data-position"),
      ).toBe("bottom");
      fireEvent.click(option);
      expect((input as HTMLInputElement).value).toBe(
        "小张 (zhang@example.com)",
      );
      fireEvent.click(screen.getByRole("button", { name: "Check access" }));

      expect(
        await screen.findByText("This user cannot access the page"),
      ).toBeTruthy();
      expect(
        screen.getByText("Restricted by ancestor page: Root"),
      ).toBeTruthy();
      expect(checkPageAccess).toHaveBeenCalledWith(
        { pageId: "page-1", userId: "user-1" },
        expect.anything(),
      );
    },
  );
});
