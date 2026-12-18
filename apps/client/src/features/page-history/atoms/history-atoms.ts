import { atom } from "jotai";

export const historyAtoms = atom<boolean>(false);
export const currentVersionId = "current";
export type CurrentVersionId = typeof currentVersionId;

export type HistoryMode = "browse" | "compare";
export const historyModeAtom = atom<HistoryMode>("browse");
export const browseHistoryIdAtom = atom<string>("");
export const compareBaseIdAtom = atom<string>("");
export const compareTargetIdAtom = atom<string>("");

export type DiffCounts = { added: number; deleted: number; total: number };
export const diffCountsAtom = atom<DiffCounts | null>(
  null as DiffCounts | null,
);

export type DiffState =
  | "idle"
  | "loadingPrevious"
  | "computing"
  | "ready"
  | "error"
  | "tooLarge";
export const diffStateAtom = atom<DiffState>("idle");
