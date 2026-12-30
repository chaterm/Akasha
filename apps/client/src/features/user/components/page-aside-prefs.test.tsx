import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { currentUserAtom } from "@/features/user/atoms/current-user-atom";
import type { ICurrentUser } from "@/features/user/types/user.types";
import { updateUser } from "@/features/user/services/user-service";
import { notifyError } from "@/lib/errors";
import PageAsidePrefs from "./page-aside-prefs";

vi.mock("@/features/user/services/user-service", () => ({
  updateUser: vi.fn(),
}));
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

beforeEach(() => {
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: false,
    media,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  localStorage.removeItem("currentUser");
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

function renderPreference(toc?: boolean, comments?: boolean) {
  const store = createStore();
  const currentUser = {
    user: {
      id: "user-1",
      settings: {
        preferences: {
          openPageTocByDefault: toc,
          openPageCommentsByDefault: comments,
        },
      },
    },
  } as ICurrentUser;
  store.set(currentUserAtom, currentUser);
  render(
    <Provider store={store}>
      <MantineProvider env="test">
        <PageAsidePrefs />
      </MantineProvider>
    </Provider>,
  );
  return {
    store,
    currentUser,
    commentsToggle: screen.getByLabelText<HTMLInputElement>(
      "Open page comments by default",
    ),
    toggle: screen.getByLabelText<HTMLInputElement>(
      "Open page table of contents by default",
    ),
  };
}

it.each([
  [undefined, true],
  [true, false],
] as const)(
  "saves the account preference from %s to %s",
  async (previous, next) => {
    const { store, currentUser, toggle } = renderPreference(previous);
    vi.mocked(updateUser).mockResolvedValue({
      ...currentUser.user,
      settings: {
        preferences: {
          ...currentUser.user.settings.preferences,
          openPageTocByDefault: next,
        },
      },
    });

    expect(toggle).toHaveProperty("checked", previous === true);
    fireEvent.click(toggle);
    expect(updateUser).toHaveBeenCalledWith({
      openPageTocByDefault: next,
    });
    await waitFor(() => expect(toggle.disabled).toBe(false));
    expect(toggle).toHaveProperty("checked", next);
    expect(
      store.get(currentUserAtom)?.user.settings.preferences
        .openPageTocByDefault,
    ).toBe(next);
  },
);

it("keeps the saved value when the request fails", async () => {
  const { toggle } = renderPreference(true);
  const error = new Error("request failed");
  vi.mocked(updateUser).mockRejectedValue(error);

  fireEvent.click(toggle);
  await waitFor(() => expect(toggle.disabled).toBe(false));
  expect(toggle.checked).toBe(true);
  expect(notifyError).toHaveBeenCalledWith(error, "Failed to update setting");
});

it.each([
  [undefined, true],
  [true, false],
] as const)(
  "saves the comments preference from %s to %s without changing the contents preference",
  async (previous, next) => {
    const { store, currentUser, toggle, commentsToggle } = renderPreference(
      true,
      previous,
    );
    vi.mocked(updateUser).mockResolvedValue({
      ...currentUser.user,
      settings: {
        preferences: {
          ...currentUser.user.settings.preferences,
          openPageCommentsByDefault: next,
        },
      },
    });

    expect(commentsToggle.checked).toBe(previous === true);
    fireEvent.click(commentsToggle);
    expect(updateUser).toHaveBeenCalledWith({
      openPageCommentsByDefault: next,
    });
    expect(toggle.disabled).toBe(true);
    await waitFor(() => expect(commentsToggle.disabled).toBe(false));
    expect(commentsToggle.checked).toBe(next);
    expect(toggle.checked).toBe(true);
    expect(
      store.get(currentUserAtom)?.user.settings.preferences
        .openPageCommentsByDefault,
    ).toBe(next);
  },
);
