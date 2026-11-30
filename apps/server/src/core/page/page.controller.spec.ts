jest.mock('../../collaboration/collaboration.gateway', () => ({
  CollaborationGateway: class CollaborationGateway {},
}));

import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PaginationOptions } from '@akasha/db/pagination/pagination-options';
import type { Page, User, Workspace } from '@akasha/db/types/entity.types';
import { withApiKeyAccess } from '../../common/auth/api-key-access';
import {
  PagePermissionRole,
  UserRole,
} from '../../common/helpers/types/permission';
import { PageAccessService } from './page-access/page-access.service';
import { PageController } from './page.controller';

describe('PageController', () => {
  const createSubject = (cannotManage: string[] = []) => {
    const pageRepo = {
      findSpaceIdsForPages: jest.fn().mockResolvedValue(['space-1', 'space-2']),
    };
    const spaceAbility = {
      createForUser: jest.fn(async (_user, spaceId) => ({
        cannot: jest.fn().mockReturnValue(cannotManage.includes(spaceId)),
      })),
    };
    const migrationService = {
      restorePageAuthors: jest.fn().mockResolvedValue({
        results: [{ pageId: 'page-1', status: 'updated' }],
      }),
    };
    const controller = new PageController(
      {} as any,
      pageRepo as any,
      {} as any,
      {} as any,
      spaceAbility as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      migrationService as any,
    );

    return { controller, pageRepo, spaceAbility, migrationService };
  };

  const dto = {
    items: [
      {
        pageId: 'page-1',
        importTaskId: 'task-1',
        creatorName: '吴静',
      },
    ],
  };

  it('具备所有目标空间管理权限时调用作者修正服务', async () => {
    const { controller, pageRepo, spaceAbility, migrationService } =
      createSubject();

    const result = await controller.restoreAuthors(
      dto as any,
      { id: 'user-1' } as any,
      { id: 'workspace-1' } as any,
    );

    expect(pageRepo.findSpaceIdsForPages).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      pageIds: ['page-1'],
    });
    expect(spaceAbility.createForUser).toHaveBeenCalledTimes(2);
    expect(migrationService.restorePageAuthors).toHaveBeenCalledWith(
      dto.items,
      'workspace-1',
    );
    expect(result.results[0].status).toBe('updated');
  });

  it('任一目标空间没有管理权限时拒绝整个请求', async () => {
    const { controller, migrationService } = createSubject(['space-2']);

    await expect(
      controller.restoreAuthors(
        dto as any,
        { id: 'user-1' } as any,
        { id: 'workspace-1' } as any,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(migrationService.restorePageAuthors).not.toHaveBeenCalled();
  });

  describe('Page source access for API keys', () => {
    const apiUser = withApiKeyAccess(
      { id: 'user-1', role: UserRole.MEMBER } as any,
      { apiKeyId: 'key-1', personalSpaceId: 'personal-1' },
    );
    const workspace = { id: 'workspace-1' } as any;

    const createPageSubject = () => {
      const pageRepo = {
        findById: jest.fn().mockResolvedValue({
          id: 'page-1',
          title: '雷雨',
          content: null,
          textContent: '雷声越过屋檐',
          spaceId: 'personal-1',
          updatedAt: new Date('2026-07-22T00:00:00.000Z'),
        }),
        searchPagesInSpace: jest.fn().mockResolvedValue([
          {
            id: 'page-1',
            title: '雷雨',
            textContent: '长风吹过城市，雷声越过屋檐，雨点落下。',
            updatedAt: new Date('2026-07-22T00:00:00.000Z'),
          },
        ]),
      };
      const pagePermissionRepo = {
        filterAccessiblePageIds: jest.fn().mockResolvedValue(['page-1']),
      };
      const spaceAbility = {
        createForUser: jest.fn().mockResolvedValue({
          cannot: jest.fn().mockReturnValue(false),
        }),
      };
      const pageAccessService = {
        validateCanReadSourceWithPermissions: jest.fn().mockResolvedValue({
          canEdit: true,
          hasRestriction: false,
        }),
        validateCanViewWithPermissions: jest.fn(),
      };
      const controller = new PageController(
        {} as any,
        pageRepo as any,
        pagePermissionRepo as any,
        {} as any,
        spaceAbility as any,
        pageAccessService as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      return { controller, pageRepo, pagePermissionRepo, spaceAbility, pageAccessService };
    };

    it('uses the source-read policy for page info', async () => {
      const { controller, pageAccessService } = createPageSubject();

      const result = await controller.getPage(
        { pageId: 'page-1' } as any,
        apiUser,
      );

      expect(
        pageAccessService.validateCanReadSourceWithPermissions,
      ).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'page-1' }),
        apiUser,
      );
      expect(
        pageAccessService.validateCanViewWithPermissions,
      ).not.toHaveBeenCalled();
      expect(result.permissions.canEdit).toBe(true);
    });

    it('uses the personal space as the default source search scope', async () => {
      const { controller, pageRepo } = createPageSubject();

      const result = await controller.searchPersonalPages(
        { query: '雷雨', limit: 5 } as any,
        apiUser,
        workspace,
      );

      expect(pageRepo.searchPagesInSpace).toHaveBeenCalledWith({
        workspaceId: 'workspace-1',
        spaceId: 'personal-1',
        query: '雷雨',
        limit: 5,
      });
      expect(result.items).toEqual([
        expect.objectContaining({
          pageId: 'page-1',
          title: '雷雨',
          excerpt: expect.stringContaining('雷声'),
        }),
      ]);
    });

    it('searches a requested shared space when the API key owner can read it', async () => {
      const { controller, pageRepo, pagePermissionRepo, spaceAbility } =
        createPageSubject();

      const result = await controller.searchPersonalPages(
        { query: '雷雨', limit: 5, spaceId: 'shared-1' } as any,
        apiUser,
        workspace,
      );

      expect(spaceAbility.createForUser).toHaveBeenCalledWith(
        apiUser,
        'shared-1',
      );
      expect(pageRepo.searchPagesInSpace).toHaveBeenCalledWith({
        workspaceId: 'workspace-1',
        spaceId: 'shared-1',
        query: '雷雨',
        limit: 5,
      });
      expect(pagePermissionRepo.filterAccessiblePageIds).toHaveBeenCalledWith({
        pageIds: ['page-1'],
        userId: 'user-1',
        spaceId: 'shared-1',
      });
      expect(result.items).toHaveLength(1);
    });

    it('rejects source search without a target space when the API key has no personal space', async () => {
      const { controller, pageRepo } = createPageSubject();
      const userWithoutPersonalSpace = withApiKeyAccess(
        { id: 'user-1', role: UserRole.MEMBER } as any,
        { apiKeyId: 'key-1', personalSpaceId: null },
      );

      await expect(
        controller.searchPersonalPages(
          { query: '雷雨', limit: 5 } as any,
          userWithoutPersonalSpace,
          workspace,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(pageRepo.searchPagesInSpace).not.toHaveBeenCalled();
    });
  });
});

describe('PageController page permissions', () => {
  const workspace = { id: 'workspace-1' } as Workspace;
  const owner = {
    id: 'owner-1',
    role: UserRole.OWNER,
    workspaceId: workspace.id,
  } as User;
  const page = {
    id: 'page-1',
    spaceId: 'space-1',
    workspaceId: workspace.id,
  } as Page;
  const dto = { pageId: page.id };
  const role = PagePermissionRole.READER;
  const groupId = 'group-1';

  function createSubject(space: {
    personalOwnerId: string | null;
    isDefaultPersonal: boolean;
  }) {
    const pageRepo = { findById: jest.fn() };
    const pagePermissionRepo = {
      hasRestrictedAncestor: jest.fn().mockResolvedValue(false),
      findRestrictedAncestor: jest.fn().mockResolvedValue(undefined),
      findPageAccessByPageId: jest.fn().mockResolvedValue({ id: 'access-1' }),
      getPagePermissionsPaginated: jest.fn().mockResolvedValue({ items: [] }),
      findPagePermissionByUserId: jest.fn().mockResolvedValue(undefined),
      findPagePermissionByGroupId: jest.fn().mockResolvedValue(undefined),
      insertPagePermissions: jest.fn(),
      deletePageAccess: jest.fn(),
      deletePagePermissionsByUserIds: jest.fn(),
      deletePagePermissionsByGroupIds: jest.fn(),
      updatePagePermissionRole: jest.fn(),
    };
    const db = {
      transaction: jest.fn(() => ({
        execute: async (callback: (transaction: object) => unknown) =>
          callback(db),
      })),
    };
    const spaceRepo = { findById: jest.fn().mockResolvedValue(space) };
    const pageAccessService = new PageAccessService(
      pagePermissionRepo as never,
      {} as never,
      spaceRepo as never,
    );
    const controller = new PageController(
      {} as never,
      pageRepo as never,
      pagePermissionRepo as never,
      {} as never,
      {} as never,
      pageAccessService,
      {} as never,
      {} as never,
      db as never,
      {} as never,
      {} as never,
    );

    return { controller, pageRepo, pagePermissionRepo, spaceRepo };
  }

  const endpoints: Array<
    [string, (controller: PageController) => Promise<unknown>]
  > = [
    [
      'permission-info',
      (controller) => controller.getPagePermissionInfo(dto, owner, workspace),
    ],
    [
      'permissions',
      (controller) =>
        controller.getPagePermissions(
          dto,
          new PaginationOptions(),
          owner,
          workspace,
        ),
    ],
    [
      'restrict',
      (controller) => controller.restrictPage(dto, owner, workspace),
    ],
    [
      'remove-restriction',
      (controller) => controller.removePageRestriction(dto, owner, workspace),
    ],
    [
      'add-permission',
      (controller) =>
        controller.addPagePermission(
          { ...dto, role, groupIds: [groupId] },
          owner,
          workspace,
        ),
    ],
    [
      'remove-permission',
      (controller) =>
        controller.removePagePermission(
          { ...dto, groupIds: [groupId] },
          owner,
          workspace,
        ),
    ],
    [
      'update-permission',
      (controller) =>
        controller.updatePagePermissionRole(
          { ...dto, role, groupId },
          owner,
          workspace,
        ),
    ],
  ];

  const publicSpace = { personalOwnerId: null, isDefaultPersonal: false };
  const defaultPersonalSpace = {
    personalOwnerId: owner.id,
    isDefaultPersonal: true,
  };
  const privateSpace = { personalOwnerId: owner.id, isDefaultPersonal: false };

  it.each(endpoints)(
    '%s scopes page lookup before checking workspace owner permissions',
    async (_, call) => {
      const { controller, pageRepo, spaceRepo, pagePermissionRepo } =
        createSubject(publicSpace);
      pageRepo.findById.mockImplementation(async (_, options) =>
        options?.workspaceId === workspace.id
          ? undefined
          : { ...page, workspaceId: 'other-workspace' },
      );

      await expect(call(controller)).rejects.toBeInstanceOf(NotFoundException);
      expect(pageRepo.findById).toHaveBeenCalledWith(page.id, {
        workspaceId: workspace.id,
      });
      expect(spaceRepo.findById).not.toHaveBeenCalled();
      expect(pagePermissionRepo.findPageAccessByPageId).not.toHaveBeenCalled();
    },
  );

  it.each(endpoints)(
    '%s rejects owner requests for a self-created private space',
    async (_, call) => {
      const { controller, pageRepo, pagePermissionRepo } =
        createSubject(privateSpace);
      pageRepo.findById.mockResolvedValue(page);

      await expect(call(controller)).rejects.toBeInstanceOf(ForbiddenException);
      expect(pagePermissionRepo.findPageAccessByPageId).not.toHaveBeenCalled();
      expect(pagePermissionRepo.deletePageAccess).not.toHaveBeenCalled();
    },
  );

  it.each(endpoints)(
    '%s remains available in public and default personal spaces',
    async (_, call) => {
      for (const space of [publicSpace, defaultPersonalSpace]) {
        const { controller, pageRepo, spaceRepo } = createSubject(space);
        pageRepo.findById.mockResolvedValue(page);

        await call(controller);
        expect(spaceRepo.findById).toHaveBeenCalledWith(
          page.spaceId,
          workspace.id,
        );
      }
    },
  );

  it('does not change permissions if the page moves before the write', async () => {
    const { controller, pageRepo, pagePermissionRepo } =
      createSubject(publicSpace);
    pageRepo.findById.mockResolvedValueOnce(page).mockResolvedValueOnce({
      ...page,
      spaceId: 'another-space',
    });

    await expect(
      controller.removePageRestriction(dto, owner, workspace),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(pageRepo.findById).toHaveBeenLastCalledWith(page.id, {
      workspaceId: workspace.id,
      withLock: true,
      trx: expect.anything(),
    });
    expect(pagePermissionRepo.deletePageAccess).not.toHaveBeenCalled();
  });
});
