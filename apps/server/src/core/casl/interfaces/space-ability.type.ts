export enum SpaceCaslAction {
  Manage = 'manage',
  Create = 'create',
  Read = 'read',
  ReadAssigned = 'read-assigned',
  Edit = 'edit',
  Delete = 'delete',
}
export enum SpaceCaslSubject {
  Settings = 'settings',
  Member = 'member',
  Page = 'page',
  Share = 'share',
}

export type ISpaceAbility =
  | [SpaceCaslAction, SpaceCaslSubject.Settings]
  | [SpaceCaslAction, SpaceCaslSubject.Member]
  | [SpaceCaslAction, SpaceCaslSubject.Page]
  | [SpaceCaslAction, SpaceCaslSubject.Share];

// Use only before a page-level check or a permission-filtered listing.
export function canReadPageScope(ability: {
  can: (action: SpaceCaslAction, subject: SpaceCaslSubject.Page) => boolean;
}) {
  return (
    ability.can(SpaceCaslAction.Read, SpaceCaslSubject.Page) ||
    hasAssignedPageAccess(ability)
  );
}

export function hasAssignedPageAccess(ability: {
  can: (action: SpaceCaslAction, subject: SpaceCaslSubject.Page) => boolean;
}) {
  return (
    !ability.can(SpaceCaslAction.Read, SpaceCaslSubject.Page) &&
    ability.can(SpaceCaslAction.ReadAssigned, SpaceCaslSubject.Page)
  );
}
