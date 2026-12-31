import { SpaceRole } from "@/lib/types.ts";
import {
  SpaceCaslAction,
  SpaceCaslSubject,
} from "@/features/space/permissions/permissions.type.ts";
import type { SpaceExportFormat } from "@/features/page/types/page.types.ts";
import type { KnowledgeSpaceIndexMode } from "@/features/page/services/page-service.ts";
import { QueryParams } from "@/lib/types.ts";

export type SpaceType = "public" | "personal";
export type SpaceFilterType = SpaceType | "created-personal" | "favorites";
export type PersonalSpaceKind = "default" | "created";
export type SpaceView = "list" | "cards";

export interface SpaceQueryParams extends QueryParams {
  canEditPages?: boolean;
  type?: SpaceFilterType;
  personalKind?: PersonalSpaceKind;
  sortByType?: boolean;
}

export interface ISpaceSharingSettings {
  disabled?: boolean;
}

export interface ISpaceCommentsSettings {
  allowViewerComments?: boolean;
}

export interface ISpaceKnowledgeSettings {
  indexMode?: KnowledgeSpaceIndexMode;
}

export interface ISpaceSettings {
  sharing?: ISpaceSharingSettings;
  comments?: ISpaceCommentsSettings;
  knowledge?: ISpaceKnowledgeSettings;
}

export interface SpaceMetadataPermissions {
  icon: boolean;
  name: boolean;
  slug: boolean;
  description: boolean;
}

export interface ISpace {
  id: string;
  name: string;
  description: string;
  logo?: string;
  slug: string;
  hostname: string;
  creatorId: string;
  personalOwnerId: string | null;
  isDefaultPersonal: boolean;
  createdAt: Date;
  updatedAt: Date;
  memberCount?: number;
  spaceId?: string;
  membership?: IMembership;
  metadataPermissions?: SpaceMetadataPermissions;
  settings?: ISpaceSettings;
  disablePublicSharing?: boolean;
  allowViewerComments?: boolean;
  knowledgeIndexMode?: KnowledgeSpaceIndexMode;
}

export interface ICreateSpace {
  name: string;
  slug: string;
  description?: string;
  type: SpaceType;
}

interface IMembership {
  userId: string;
  role: SpaceRole;
  permissions?: Permissions;
}

interface Permission {
  action: SpaceCaslAction;
  subject: SpaceCaslSubject;
}

type Permissions = Permission[];

export interface IAddSpaceMember {
  spaceId: string;
  role: string;
  userIds?: string[];
  groupIds?: string[];
}

export interface IRemoveSpaceMember {
  spaceId: string;
  userId?: string;
  groupId?: string;
}

export interface IChangeSpaceMemberRole {
  spaceId: string;
  userId?: string;
  groupId?: string;
}

export interface SpaceUserInfo {
  id: string;
  name: string;
  email?: string;
  avatarUrl: string;
  isAgent?: boolean;
  type: "user";
}

export interface SpaceGroupInfo {
  id: string;
  name: string;
  isDefault: boolean;
  memberCount: number;
  type: "group";
}

export type ISpaceMember = { role: string } & (SpaceUserInfo | SpaceGroupInfo);

export interface IExportSpaceParams {
  spaceId: string;
  format: SpaceExportFormat;
}
