import { atom } from "jotai";

type SidebarFindSource = {
  spaceSlug: string;
  pages: { id: string; label: string }[];
  scrollTo: (id: string) => void;
};

export const sidebarFindSourceAtom = atom(null as SidebarFindSource | null);
type SidebarFindHighlight = {
  matchIds: ReadonlySet<string>;
  activeId: string | null;
};

export const sidebarFindHighlightAtom = atom(
  null as SidebarFindHighlight | null,
);
