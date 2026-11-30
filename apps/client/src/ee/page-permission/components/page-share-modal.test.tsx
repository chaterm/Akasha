import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PageShareModal } from "./page-share-modal";

const { getSpace, getRestrictionInfo, getPage } = vi.hoisted(() => ({
  getSpace: vi.fn(),
  getRestrictionInfo: vi.fn(),
  getPage: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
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
  });

  afterAll(() => vi.unstubAllGlobals());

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
});
