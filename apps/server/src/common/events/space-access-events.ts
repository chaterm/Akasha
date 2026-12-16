export const SPACE_ACCESS_CHANGED = 'space.access-changed';

export type SpaceAccessChange =
  | { spaceId: string; userIds?: string[]; pageIds?: string[] }
  | { spaceId?: never; userIds: string[]; pageIds?: never };
