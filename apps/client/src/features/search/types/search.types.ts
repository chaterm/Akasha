import { IUser } from "@/features/user/types/user.types.ts";
import { IGroup } from "@/features/group/types/group.types.ts";
import { ISpace } from "@/features/space/types/space.types.ts";
import { IPage } from "@/features/page/types/page.types.ts";

export interface IPageSearch {
  id: string;
  title: string;
  icon: string;
  parentPageId: string;
  slugId: string;
  creatorId: string;
  createdAt: Date;
  updatedAt: Date;
  rank: string;
  highlight: string;
  matchedText: string[];
  wholeWord: boolean;
  space: Partial<ISpace>;
}

export interface IPageSearchPage {
  items: IPageSearch[];
  total: number;
}

export interface SearchSuggestionParams {
  query: string;
  includeUsers?: boolean;
  excludeDeactivatedUsers?: boolean;
  recentMentionUserIds?: string[];
  includeGroups?: boolean;
  includePages?: boolean;
  spaceId?: string;
  limit?: number;
}

export interface ISuggestionResult {
  hasRecentMentions?: boolean;
  users?: Partial<IUser[]>;
  groups?: Partial<IGroup[]>;
  pages?: Partial<IPage[]>;
}

export interface IPageSearchParams {
  query: string;
  spaceId?: string;
  shareId?: string;
  creatorId?: string;
  labelIds?: string[];
  labelNames?: string[];
  titleOnly?: boolean;
  modifiedFrom?: string;
  modifiedTo?: string;
  limit?: number;
  offset?: number;
}

export interface IAttachmentSearch {
  id: string;
  fileName: string;
  pageId: string;
  creatorId: string;
  createdAt: Date;
  updatedAt: Date;
  rank: string;
  highlight: string;
  space: {
    id: string;
    name: string;
    slug: string;
    icon: string;
  };
  page: {
    id: string;
    title: string;
    slugId: string;
  };
}
