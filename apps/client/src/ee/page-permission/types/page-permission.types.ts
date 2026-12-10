export enum PagePermissionRole {
  READER = "reader",
  WRITER = "writer",
}

export type IAddPagePermission = {
  pageId: string;
  role: PagePermissionRole;
  userIds?: string[];
  groupIds?: string[];
};

export type IRemovePagePermission = {
  pageId: string;
  userIds?: string[];
  groupIds?: string[];
};

export type IUpdatePagePermissionRole = {
  pageId: string;
  role: PagePermissionRole;
  userId?: string;
  groupId?: string;
};

export type IPageRestrictionInfo = {
  restrictionId?: string;
  hasDirectRestriction: boolean;
  hasInheritedRestriction: boolean;
  inheritedFrom?: {
    id: string;
    slugId: string;
    title: string;
  };
  userAccess: {
    canView: boolean;
    canEdit: boolean;
    canManage: boolean;
  };
};

export type IPageAccessCheckResult =
  | { canAccess: true }
  | { canAccess: false; reason: "user_disabled" | "space_access_required" }
  | {
      canAccess: false;
      reason: "page_restrictions";
      restrictedPages: { id: string; title: string | null; isAncestor: boolean }[];
    };

type IPagePermissionBase = {
  id: string;
  name: string;
  role: string;
  createdAt: string;
};

export type IPagePermissionUser = IPagePermissionBase & {
  type: "user";
  email: string;
  avatarUrl: string | null;
};

export type IPagePermissionGroup = IPagePermissionBase & {
  type: "group";
  memberCount: number;
  isDefault: boolean;
};

export type IPagePermissionMember = IPagePermissionUser | IPagePermissionGroup;
