import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

const permissions = vi.hoisted(() => ({ canRestore: false, canDelete: false }));

vi.mock("@/main", () => ({ queryClient: {} }));
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/features/space/queries/space-query", () => ({
  useGetSpaceBySlugQuery: () => ({
    data: {
      id: "space-1",
      membership: {
        permissions: permissions.canDelete
          ? [{ action: "manage", subject: "settings" }]
          : [],
      },
    },
  }),
}));
vi.mock("@/features/page/queries/page-query", () => ({
  useDeletedPagesQuery: () => ({
    data: {
      items: [
        {
          id: "page-1",
          canRestore: permissions.canRestore,
          title: "Deleted page",
          content: {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "Deleted page body" }],
              },
            ],
          },
          deletedAt: "2026-11-30T00:00:00Z",
        },
      ],
    },
  }),
  useRestorePageMutation: () => ({}),
  useDeletePageMutation: () => ({}),
}));

let Trash: typeof import("./trash").default;
beforeAll(async () => {
  vi.stubGlobal("WebGLRenderingContext", class {});
  vi.stubGlobal("WebGL2RenderingContext", class {});
  ({ default: Trash } = await import("./trash"));
}, 180000);

beforeEach(() => {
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
afterEach(() => vi.unstubAllGlobals());

function renderTrash() {
  return render(
    <MemoryRouter>
      <MantineProvider env="test">
        <Trash />
      </MantineProvider>
    </MemoryRouter>,
  );
}

it("opens a read-only preview when clicking a deleted page", async () => {
  renderTrash();
  fireEvent.click(screen.getByText("Deleted page"));

  const preview = within(
    await screen.findByRole("dialog", { name: "Preview" }),
  );
  expect(preview.getByRole("heading", { name: "Deleted page" })).toBeTruthy();
  expect(
    preview
      .getByText("Deleted page body")
      .closest("[contenteditable]")
      ?.getAttribute("contenteditable"),
  ).toBe("false");
});

it.each([
  { canRestore: true, canDelete: false },
  { canRestore: false, canDelete: true },
  { canRestore: false, canDelete: false },
])("shows only allowed trash actions for %j", async (permission) => {
  Object.assign(permissions, permission);
  renderTrash();

  const menuButton = screen.queryByRole("button", { name: "Page actions" });
  if (permission.canRestore || permission.canDelete) {
    fireEvent.click(menuButton);
    const menu = within(await screen.findByRole("menu"));
    expect(Boolean(menu.queryByRole("menuitem", { name: "Restore" }))).toBe(
      permission.canRestore,
    );
    expect(Boolean(menu.queryByRole("menuitem", { name: "Delete" }))).toBe(
      permission.canDelete,
    );
  } else {
    expect(menuButton).toBeNull();
  }
});
