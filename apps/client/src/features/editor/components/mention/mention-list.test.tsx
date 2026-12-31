import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen } from "@testing-library/react";
import { recentMentionIds, rememberMention } from "./recent-mentions";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import MentionList from "./mention-list";

const mentionListMocks = vi.hoisted(() => ({
  searchSuggestions: vi.fn(),
  suggestionResult: {
    data: { users: [], pages: [] },
    isLoading: false,
  },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("react-router-dom", () => ({
  useParams: () => ({}),
}));

vi.mock("@/features/search/queries/search-query.ts", () => ({
  useSearchSuggestionsQuery: mentionListMocks.searchSuggestions,
}));

vi.mock("@/features/space/queries/space-query.ts", () => ({
  useSpaceQuery: () => ({ data: { id: "space-1" } }),
}));

vi.mock("@/features/page/queries/page-query", () => ({
  usePageQuery: () => ({ data: {} }),
  useCreatePageMutation: () => ({ mutateAsync: vi.fn() }),
}));

vi.mock("@/features/websocket/use-query-emit", () => ({
  useQueryEmit: () => vi.fn(),
}));

vi.mock("jotai", () => ({
  useAtom: () => [{ user: { id: "user-1" } }, vi.fn()],
}));

vi.mock("@/features/user/atoms/current-user-atom.ts", () => ({
  currentUserAtom: {},
}));

vi.mock("@/features/page/tree/atoms/tree-data-atom", () => ({
  treeDataAtom: {},
}));

describe("MentionList", () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  beforeEach(() => {
    sessionStorage.removeItem("recent-mentions:user-1");
    mentionListMocks.searchSuggestions.mockClear();
    mentionListMocks.searchSuggestions.mockReturnValue(
      mentionListMocks.suggestionResult,
    );
  });

  it("uses recent mentions before typing and switches to all users after input", () => {
    const recipient = "01900000-0000-7000-8000-000000000001";
    const props = {
      editor: { storage: {} } as any,
      items: [] as [],
      command: vi.fn(),
      range: { from: 0, to: 1 },
      text: "@",
    };
    const view = (query: string) => (
      <MantineProvider>
        <MentionList {...props} query={query} />
      </MantineProvider>
    );
    mentionListMocks.searchSuggestions.mockReturnValue({
      data: {
        hasRecentMentions: true,
        users: [{ id: recipient, name: "Alice" }],
      },
      isLoading: false,
    });
    const { rerender, unmount } = render(view(""));
    expect(mentionListMocks.searchSuggestions).toHaveBeenLastCalledWith(
      expect.objectContaining({
        recentMentionUserIds: [],
        excludeDeactivatedUsers: true,
      }),
    );
    expect(screen.getByText("Recently mentioned")).toBeTruthy();
    fireEvent.click(screen.getByRole("option"));
    expect(props.command).toHaveBeenCalledWith(
      expect.objectContaining({ entityId: recipient, entityType: "user" }),
    );
    expect(recentMentionIds("user-1")).toEqual([recipient]);
    mentionListMocks.searchSuggestions.mockReturnValue({ isLoading: true });
    rerender(view("Bo"));
    expect(screen.queryByText("Alice")).toBeNull();
    expect(
      mentionListMocks.searchSuggestions.mock.lastCall[0],
    ).not.toHaveProperty("recentMentionUserIds");
    mentionListMocks.searchSuggestions.mockReturnValue({
      data: { users: [{ id: "b", name: "Bob" }] },
      isLoading: false,
    });
    rerender(view("Bob"));
    expect(screen.getByText("Bob")).toBeTruthy();
    unmount();
    render(view(""));
    expect(
      mentionListMocks.searchSuggestions.mock.lastCall[0].recentMentionUserIds,
    ).toEqual([recipient]);
  });

  it("keeps the last ten distinct selections per account", () => {
    const ids = Array.from(
      { length: 12 },
      (_, i) => `01900000-0000-7000-8000-${String(i).padStart(12, "0")}`,
    );
    ids.forEach((id) => rememberMention("user-1", id));
    rememberMention("user-1", ids[4]);
    expect(recentMentionIds("user-1")).toEqual([
      ids[4],
      ...ids
        .slice(2)
        .reverse()
        .filter((id) => id !== ids[4]),
    ]);
    expect(recentMentionIds("user-2")).toEqual([]);
  });

  it("preloads five pages and searches ten pages without users", () => {
    const editor = { storage: {} } as any;
    const baseProps = {
      command: vi.fn(),
      editor,
      items: [] as [],
      range: { from: 0, to: 0 },
      text: "",
      pageOnly: true,
    };

    const { rerender } = render(
      <MantineProvider>
        <MentionList {...baseProps} query="" />
      </MantineProvider>,
    );

    expect(mentionListMocks.searchSuggestions).toHaveBeenLastCalledWith({
      query: "",
      includeUsers: false,
      includePages: true,
      spaceId: "space-1",
      limit: 5,
      preload: true,
    });

    rerender(
      <MantineProvider>
        <MentionList {...baseProps} query="roadmap" />
      </MantineProvider>,
    );

    expect(mentionListMocks.searchSuggestions).toHaveBeenLastCalledWith({
      query: "roadmap",
      includeUsers: false,
      includePages: true,
      spaceId: "space-1",
      limit: 10,
      preload: true,
    });
  });

  it("never renders people in a page-only mention list", async () => {
    mentionListMocks.searchSuggestions.mockReturnValue({
      data: {
        users: [{ id: "user-1", name: "Alice", avatarUrl: null }],
        pages: [
          {
            id: "page-1",
            title: "Roadmap",
            slugId: "roadmap-abc123",
            icon: null,
          },
        ],
      },
      isLoading: false,
    });

    render(
      <MantineProvider>
        <MentionList
          command={vi.fn()}
          editor={{ storage: {} } as any}
          items={[]}
          range={{ from: 0, to: 0 }}
          text=""
          pageOnly
          query="roadmap"
        />
      </MantineProvider>,
    );

    await screen.findByText("Roadmap");
    expect(screen.queryByText("Alice")).toBeNull();
    expect(screen.queryByText("People")).toBeNull();
  });
});
