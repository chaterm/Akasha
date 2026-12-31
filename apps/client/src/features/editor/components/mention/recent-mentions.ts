import { validate as isUuid } from "uuid";

// The server supplies saved mention history. Keep only IDs for this session's
// selections so repeats and mentions awaiting autosave are immediately usable.
export function recentMentionIds(userId: string): string[] {
  if (!userId) return [];
  try {
    const stored = JSON.parse(
      sessionStorage.getItem(`recent-mentions:${userId}`) ?? "[]",
    );
    return Array.isArray(stored) ? stored.filter(isUuid).slice(0, 10) : [];
  } catch {
    return [];
  }
}

export function rememberMention(userId: string, recipientId: string) {
  if (!userId || userId === recipientId || !isUuid(recipientId)) return;
  const ids = [
    recipientId,
    ...recentMentionIds(userId).filter((id) => id !== recipientId),
  ];
  try {
    sessionStorage.setItem(
      `recent-mentions:${userId}`,
      JSON.stringify(ids.slice(0, 10)),
    );
  } catch {
    // Storage may be blocked; inserting a mention should still work.
  }
}
