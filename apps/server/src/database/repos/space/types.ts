import { PaginationOptions } from '../../pagination/pagination-options';

export interface SpaceListOptions extends PaginationOptions {
  canEditPages?: boolean;
  type?: 'public' | 'personal' | 'created-personal' | 'favorites';
  ownerId?: string;
  favoriteUserId?: string;
  personalKind?: 'default' | 'created';
  sortByType?: boolean;
  ownerQuery?: string;
}

export interface UserSpaceRole {
  userId: string;
  role: string;
}

export interface UserSpaceRoleWithSpaceId extends UserSpaceRole {
  spaceId: string;
}

interface SpaceUserInfo {
  id: string;
  name: string;
  email?: string;
  avatarUrl: string;
  isAgent?: boolean;
  type: 'user';
}

interface SpaceGroupInfo {
  id: string;
  name: string;
  isDefault: boolean;
  memberCount: number;
  type: 'group';
}

export type MemberInfo = SpaceUserInfo | SpaceGroupInfo;
