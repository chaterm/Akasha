import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { PublishTab } from "./publish-tab";

const { createShare } = vi.hoisted(() => ({ createShare: vi.fn() }));

vi.mock("@/features/share/queries/share-query", () => ({
  useShareForPageQuery: () => ({}),
  useCreateShareMutation: () => ({ mutate: createShare }),
  useDeleteShareMutation: () => ({}),
  useUpdateShareMutation: () => ({}),
}));
vi.mock("@/ee/hooks/use-trial", () => ({
  default: () => ({ isTrial: false }),
}));
vi.mock("@/lib", () => ({ getPageIcon: () => null }));
vi.mock("@/lib/config", () => ({
  getAppUrl: () => "https://akasha.test",
  isCloud: () => false,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: () => undefined },
}));
vi.mock("@/lib/date-locale", () => ({ useDateFnsLocale: () => undefined }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("sends the selected expiration when publishing a page", () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  render(
    <MantineProvider env="test">
      <MemoryRouter>
        <PublishTab pageId="page-1" />
      </MemoryRouter>
    </MantineProvider>,
  );

  fireEvent.change(screen.getByRole("combobox", { name: "Link expiration" }), {
    target: { value: "30" },
  });
  fireEvent.click(screen.getByLabelText("Share to web"));

  expect(createShare).toHaveBeenCalledWith({
    pageId: "page-1",
    includeSubPages: true,
    searchIndexing: false,
    expiresInDays: 30,
  });
});
