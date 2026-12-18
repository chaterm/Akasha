import { atomWithStorage } from "jotai/utils";

// Four recents plus the palette cell fill exactly one row of five.
export const RECENT_COLORS_LIMIT = 4;

export const recentTextColorsAtom = atomWithStorage<string[]>(
  "editor-recent-text-colors",
  [],
);

export const recentHighlightColorsAtom = atomWithStorage<string[]>(
  "editor-recent-highlight-colors",
  [],
);

export const addRecentColor = (colors: string[], color: string) =>
  [color, ...colors.filter((item) => item !== color)].slice(
    0,
    RECENT_COLORS_LIMIT,
  );
