import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { SpaceRole } from "@/lib/types.ts";
import AddSpaceMembersModal from "./add-space-members-modal";

const addMembers = vi.hoisted(() => vi.fn());

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/features/space/queries/space-query.ts", () => ({
  useAddSpaceMemberMutation: () => ({ mutateAsync: addMembers }),
}));
vi.mock("@/features/group/queries/group-query.ts", () => ({
  useGroupTreeQuery: () => ({
    data: [
      {
        id: "g1",
        name: "design",
        displayName: "Design",
        children: [],
        members: [{ id: "u1", name: "张三" }],
      },
    ],
  }),
}));
vi.mock("@/features/search/queries/search-query.ts", () => ({
  useSearchSuggestionsQuery: ({ query }: { query: string }) => ({
    data: {
      users: [
        { id: "u2", name: "Li Ming" },
        { id: "u3", name: "王五" },
      ].filter((user) => user.name.includes(query)),
    },
  }),
}));
vi.mock("@/components/ui/custom-avatar.tsx", () => ({
  CustomAvatar: () => null,
}));
vi.mock("./space-member-role.tsx", () => ({ SpaceMemberRole: () => null }));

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

it("keeps selected names across searches and submits only user and group IDs", async () => {
  render(
    <MantineProvider env="test">
      <AddSpaceMembersModal spaceId="space" />
    </MantineProvider>,
  );
  fireEvent.click(screen.getByText("Add space members"));
  const input = screen.getByPlaceholderText("Search for users and groups");
  fireEvent.focus(input);
  fireEvent.click(await screen.findByRole("checkbox"));
  fireEvent.change(input, { target: { value: "Li" } });
  await screen.findByText("Li Ming");
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.change(input, { target: { value: "王" } });
  await screen.findByText("王五");
  expect(screen.getByText("Li Ming")).toBeTruthy();
  expect(screen.getByText("Design")).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Remove 王五" }));
  fireEvent.click(screen.getByText("Add"));
  expect(addMembers).toHaveBeenCalledWith({
    spaceId: "space",
    userIds: ["u2"],
    groupIds: ["g1"],
    role: SpaceRole.WRITER,
  });
});
