import { SpaceMemberRepo } from '@akasha/db/repos/space/space-member.repo';
import { SpaceRepo } from '@akasha/db/repos/space/space.repo';
import { UserRole } from '../../../common/helpers/types/permission';
import { SpaceAuthorizationService } from './space-authorization.service';

describe('SpaceAuthorizationService', () => {
  const spaceRepo = {
    filterSharedOrOwnedSpaceIds: jest.fn(),
  };

  beforeEach(() => jest.resetAllMocks());

  it.each([UserRole.OWNER, UserRole.ADMIN])(
    'returns all requested spaces for a workspace %s',
    async (role) => {
      const spaceMemberRepo = {
        findUserSpaceRolesForSpaces: jest.fn(),
      };
      const service = new SpaceAuthorizationService(
        spaceMemberRepo as unknown as SpaceMemberRepo,
        spaceRepo as unknown as SpaceRepo,
      );

      await expect(
        service.filterReadableSpaceIds({
          user: {
            id: 'owner-1',
            role,
            workspaceId: 'workspace-1',
          },
          spaceIds: ['space-1', 'space-2'],
        }),
      ).resolves.toEqual(['space-1', 'space-2']);

      expect(
        spaceMemberRepo.findUserSpaceRolesForSpaces,
      ).not.toHaveBeenCalled();
    },
  );

  it.each([UserRole.OWNER, UserRole.ADMIN, UserRole.MEMBER])(
    'excludes personal spaces owned by other users for a workspace %s',
    async (role) => {
      const spaceMemberRepo = {
        findUserSpaceRolesForSpaces: jest.fn().mockResolvedValue([
          { spaceId: 'other-private-unbound', role: 'reader' },
          { spaceId: 'own-private', role: 'admin' },
          { spaceId: 'shared-by-role', role: 'reader' },
        ]),
      };
      const service = new SpaceAuthorizationService(
        spaceMemberRepo as unknown as SpaceMemberRepo,
        spaceRepo as unknown as SpaceRepo,
      );
      spaceRepo.filterSharedOrOwnedSpaceIds.mockResolvedValue([
        'shared-by-role',
        'own-private',
        'shared-by-key',
      ]);
      const spaceIds = [
        'other-private-bound',
        'other-private-unbound',
        'shared-by-key',
        'own-private',
        'shared-by-role',
      ];

      await expect(
        service.filterReadableSpaceIds({
          user: { id: 'user-1', role, workspaceId: 'workspace-1' },
          spaceIds,
          robotScope: { boundSpaceIds: ['other-private-bound', 'shared-by-key'] },
        }),
      ).resolves.toEqual(['shared-by-key', 'own-private', 'shared-by-role']);
      expect(spaceRepo.filterSharedOrOwnedSpaceIds).toHaveBeenCalledWith({
        workspaceId: 'workspace-1',
        userId: 'user-1',
        spaceIds,
      });
      if (role === UserRole.MEMBER) {
        expect(spaceMemberRepo.findUserSpaceRolesForSpaces).toHaveBeenCalledWith({
          userId: 'user-1',
          spaceIds: ['own-private', 'shared-by-role'],
        });
      }
    },
  );

  it('applies the same privacy boundary to robot queries without bindings', async () => {
    const spaceMemberRepo = {
      findUserSpaceRolesForSpaces: jest.fn(),
    };
    const service = new SpaceAuthorizationService(
      spaceMemberRepo as unknown as SpaceMemberRepo,
      spaceRepo as unknown as SpaceRepo,
    );
    spaceRepo.filterSharedOrOwnedSpaceIds.mockResolvedValue(['own-private']);

    await expect(
      service.filterReadableSpaceIds({
        user: { id: 'user-1', role: UserRole.OWNER, workspaceId: 'workspace-1' },
        spaceIds: ['other-private', 'own-private'],
        robotScope: { boundSpaceIds: [] },
      }),
    ).resolves.toEqual(['own-private']);
  });

  it('returns spaces where a normal user has any readable role', async () => {
    const spaceMemberRepo = {
      findUserSpaceRolesForSpaces: jest.fn().mockResolvedValue([
        { userId: 'user-1', spaceId: 'space-1', role: 'reader' },
        { userId: 'user-1', spaceId: 'space-2', role: 'writer' },
        { userId: 'user-1', spaceId: 'space-2', role: 'reader' },
      ]),
    };
    const service = new SpaceAuthorizationService(
      spaceMemberRepo as unknown as SpaceMemberRepo,
      spaceRepo as unknown as SpaceRepo,
    );

    await expect(
      service.filterReadableSpaceIds({
        user: {
          id: 'user-1',
          role: UserRole.MEMBER,
          workspaceId: 'workspace-1',
        },
        spaceIds: ['space-1', 'space-2', 'space-3'],
      }),
    ).resolves.toEqual(['space-1', 'space-2']);

    expect(spaceMemberRepo.findUserSpaceRolesForSpaces).toHaveBeenCalledWith({
      userId: 'user-1',
      spaceIds: ['space-1', 'space-2', 'space-3'],
    });
  });
});
