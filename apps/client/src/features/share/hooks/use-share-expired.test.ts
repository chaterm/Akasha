import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useShareExpired } from "./use-share-expired";

afterEach(() => vi.useRealTimers());

it("expires a 30-day share in an already open page", () => {
  vi.useFakeTimers();
  const duration = 30 * 86_400_000;
  const expiresAt = new Date(Date.now() + duration).toISOString();
  const { result } = renderHook(() => useShareExpired(expiresAt));

  act(() => vi.advanceTimersByTime(duration - 1));
  expect(result.current).toBe(false);
  act(() => vi.advanceTimersByTime(1));
  expect(result.current).toBe(true);
});
