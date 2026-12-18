import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import SpaceSettingsModal from "./settings-modal";

interface MockSpace {
  id: string;
  name: string;
  personalOwnerId: string | null;
  isDefaultPersonal: boolean;
  membership?: { permissions: [] };
}

const mocks = vi.hoisted(() => ({
  space: undefined as MockSpace | undefined,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@/features/space/queries/space-query.ts", () => ({
  useSpaceQuery: () => ({ data: mocks.space, isLoading: false }),
}));

vi.mock("@/features/space/permissions/use-space-ability.ts", () => ({
  useSpaceAbility: () => ({
    can: () => true,
    cannot: () => false,
  }),
}));

vi.mock("./space-details.tsx", () => ({
  default: () => <div>space-details</div>,
}));

vi.mock("./space-members.tsx", () => ({
  default: ({ readOnly, action }: { readOnly: boolean; action?: React.ReactNode }) => (
    <div>
      {readOnly ? "readonly-members" : "editable-members"}
      {action}
    </div>
  ),
}));

vi.mock("./add-space-members-modal.tsx", () => ({
  default: () => <button>Add space members</button>,
}));

vi.mock("./space-security-settings.tsx", () => ({
  default: () => <div>space-security-settings</div>,
}));

function renderSettingsModal() {
  return render(
    <MantineProvider env="test">
      <SpaceSettingsModal
        spaceId={mocks.space.id}
        opened
        onClose={() => undefined}
      />
    </MantineProvider>,
  );
}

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

describe("SpaceSettingsModal", () => {
  it("opens a read-only member list without security settings for private spaces", () => {
    mocks.space = {
      id: "private-space",
      name: "Private space",
      personalOwnerId: "user-1",
      isDefaultPersonal: false,
      membership: { permissions: [] },
    };

    renderSettingsModal();

    expect(
      screen.getByRole("tab", { name: "Settings", selected: true }),
    ).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Security" })).toBeNull();
    expect(screen.getByText("space-details")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Members" }));
    expect(screen.getByRole("tabpanel", { name: "Members" })).toBeTruthy();
    expect(screen.getByText("readonly-members")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add space members" })).toBeNull();
  });

  it("shows member and security settings for user spaces", () => {
    mocks.space = {
      id: "user-space",
      name: "User space",
      personalOwnerId: "user-1",
      isDefaultPersonal: true,
      membership: { permissions: [] },
    };

    renderSettingsModal();

    expect(screen.getByRole("tab", { name: "Members" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Security" })).toBeTruthy();
    expect(screen.getByText("editable-members")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add space members" })).toBeTruthy();
  });
});
