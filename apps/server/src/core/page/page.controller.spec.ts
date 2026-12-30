jest.mock('../../collaboration/collaboration.gateway', () => ({
  CollaborationGateway: class CollaborationGateway {},
}));

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { MovePageDto } from './dto/move-page.dto';
import { PaginationOptions } from '@akasha/db/pagination/pagination-options';
import type { Page, User, Workspace } from '@akasha/db/types/entity.types';
import { withApiKeyAccess } from '../../common/auth/api-key-access';
import {
  PagePermissionRole,
  UserRole,
} from '../../common/helpers/types/permission';
import { PageAccessService } from './page-access/page-access.service';
import { AgentAccessService } from './page-access/agent-access.service';
import { AGENT_CAPABILITY } from '../../common/decorators/agent-callable.decorator';
import { AgentCapability } from '../../common/auth/agent-capability';
import { UserType } from '../../common/auth/user-type';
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
          can: jest.fn().mockReturnValue(true),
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
      canUserEditPage: jest.fn().mockResolvedValue({ hasAnyRestriction: false }),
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
    const spaceAbility = { createForUser: jest.fn() };
    const userRepo = { findById: jest.fn() };
    const pageAccessService = new PageAccessService(
      pagePermissionRepo as never,
      spaceAbility as never,
      spaceRepo as never,
      userRepo as never,
    );
    const controller = new PageController(
      { notifyAccessChange: jest.fn() } as never,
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
      new AgentAccessService({} as never, pageAccessService),
    );

    return {
      controller,
      pageRepo,
      pagePermissionRepo,
      spaceRepo,
      spaceAbility,
      userRepo,
    };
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

  it('rejects a reader before looking up the user whose access is being checked', async () => {
    const { controller, pageRepo, spaceAbility, userRepo } =
      createSubject(publicSpace);
    pageRepo.findById.mockResolvedValue(page);
    spaceAbility.createForUser.mockResolvedValue({
      can: jest.fn((action) => action === 'read'),
      cannot: jest.fn((action) => action === 'edit'),
    });

    await expect(
      controller.checkPageAccess(
        { ...dto, userId: 'target-1' },
        { ...owner, role: UserRole.MEMBER },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(userRepo.findById).not.toHaveBeenCalled();
  });

  it('checks access for a user in the page workspace when the caller can edit', async () => {
    const { controller, pageRepo, userRepo } = createSubject(publicSpace);
    pageRepo.findById.mockResolvedValue(page);
    userRepo.findById.mockResolvedValue({ ...owner, userType: UserType.NORMAL });

    await expect(
      controller.checkPageAccess({ ...dto, userId: owner.id }, owner),
    ).resolves.toEqual({ canAccess: true });
    expect(userRepo.findById).toHaveBeenCalledWith(owner.id, workspace.id);
  });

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

  const agentAccess = (spaceIds: string[]) =>
    ({ apiKeyId: 'agent-key-1', workspace, spaceIds }) as never;

  const agentEndpoints: Array<
    [
      string,
      AgentCapability,
      (controller: PageController, access: never) => Promise<unknown>,
    ]
  > = [
    [
      'getPagePermissionInfo',
      AgentCapability.PAGE_PERMISSION_READ,
      (controller, access) =>
        controller.getPagePermissionInfo(dto, owner, workspace, access),
    ],
    [
      'restrictPage',
      AgentCapability.PAGE_PERMISSION_MANAGE,
      (controller, access) =>
        controller.restrictPage(dto, owner, workspace, access),
    ],
    [
      'removePageRestriction',
      AgentCapability.PAGE_PERMISSION_MANAGE,
      (controller, access) =>
        controller.removePageRestriction(dto, owner, workspace, access),
    ],
    [
      'addPagePermission',
      AgentCapability.PAGE_PERMISSION_MANAGE,
      (controller, access) =>
        controller.addPagePermission(
          { ...dto, role, groupIds: [groupId] },
          owner,
          workspace,
          access,
        ),
    ],
    [
      'removePagePermission',
      AgentCapability.PAGE_PERMISSION_MANAGE,
      (controller, access) =>
        controller.removePagePermission(
          { ...dto, groupIds: [groupId] },
          owner,
          workspace,
          access,
        ),
    ],
    [
      'updatePagePermissionRole',
      AgentCapability.PAGE_PERMISSION_MANAGE,
      (controller, access) =>
        controller.updatePagePermissionRole(
          { ...dto, role, groupId },
          owner,
          workspace,
          access,
        ),
    ],
  ];

  it.each(agentEndpoints)(
    '%s declares its Agent capability',
    (handler, capability) => {
      expect(
        Reflect.getMetadata(
          AGENT_CAPABILITY,
          (PageController.prototype as any)[handler],
        ),
      ).toBe(capability);
    },
  );

  it.each(agentEndpoints)(
    '%s rejects pages outside the Agent key spaces',
    async (_, __, call) => {
      const { controller, pageRepo, spaceRepo, pagePermissionRepo } =
        createSubject(publicSpace);
      pageRepo.findById.mockResolvedValue(page);

      await expect(
        call(controller, agentAccess(['other-space'])),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(spaceRepo.findById).not.toHaveBeenCalled();
      expect(pagePermissionRepo.findPageAccessByPageId).not.toHaveBeenCalled();
    },
  );

  it.each(agentEndpoints)(
    '%s still applies user permissions inside the Agent key spaces',
    async (_, __, call) => {
      const { controller, pageRepo, pagePermissionRepo } =
        createSubject(privateSpace);
      pageRepo.findById.mockResolvedValue(page);

      await expect(
        call(controller, agentAccess([page.spaceId])),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(pagePermissionRepo.findPageAccessByPageId).not.toHaveBeenCalled();
    },
  );

  it.each(agentEndpoints)(
    '%s works for pages inside the Agent key spaces',
    async (_, __, call) => {
      const { controller, pageRepo, spaceRepo } = createSubject(publicSpace);
      pageRepo.findById.mockResolvedValue(page);

      await call(controller, agentAccess([page.spaceId]));
      expect(spaceRepo.findById).toHaveBeenCalledWith(
        page.spaceId,
        workspace.id,
      );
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

describe('PageController Agent space scope', () => {
  const workspace = { id: 'workspace-1' } as Workspace;
  const user = { id: 'user-1', workspaceId: workspace.id } as User;
  const agentAccess = { apiKeyId: 'agent-key-1', workspace, spaceIds: ['space-1'] } as never;

  function createSubject() {
    const pageService = {
      movePage: jest.fn(),
      nextPagePosition: jest.fn().mockResolvedValue('a0001'),
      removePage: jest.fn(),
      forceDelete: jest.fn(),
      getRecentPages: jest.fn().mockResolvedValue({ items: [] }),
      getRecentSpacePages: jest.fn().mockResolvedValue({ items: [] }),
    };
    const pageRepo = { findById: jest.fn() };
    const spaceAbility = {
      createForUser: jest.fn().mockResolvedValue({
        cannot: jest.fn().mockReturnValue(false),
      }),
    };
    const pageAccessService = {
      validateCanEdit: jest.fn(),
      assertNotAssignedOnly: jest.fn(),
    };
    const controller = new PageController(
      pageService as never,
      pageRepo as never,
      {} as never,
      {} as never,
      spaceAbility as never,
      pageAccessService as never,
      {} as never,
      {} as never,
      {} as never,
      { log: jest.fn() } as never,
      {} as never,
      new AgentAccessService({} as never, pageAccessService as never),
    );
    return { controller, pageService, pageRepo, spaceAbility, pageAccessService };
  }

  it.each([
    ['movePage', AgentCapability.PAGE_MOVE],
    ['delete', AgentCapability.PAGE_DELETE],
    ['getRecentPages', AgentCapability.PAGE_READ],
  ])('%s declares its Agent capability', (handler, capability) => {
    expect(
      Reflect.getMetadata(
        AGENT_CAPABILITY,
        (PageController.prototype as any)[handler],
      ),
    ).toBe(capability);
  });

  describe('movePage', () => {
    const source = {
      id: 'page-1',
      workspaceId: workspace.id,
      spaceId: 'space-1',
      parentPageId: 'old-parent',
    };
    const parent = { ...source, id: 'new-parent', parentPageId: null };
    const move = {
      pageId: source.id,
      parentPageId: parent.id,
      position: 'a0002',
    };
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    const parse = (body: object) =>
      pipe.transform(body, { type: 'body', metatype: MovePageDto });

    it('keeps the cross-space endpoint off the Agent allowlist', () => {
      expect(
        Reflect.getMetadata(
          AGENT_CAPABILITY,
          PageController.prototype.movePageToSpace,
        ),
      ).toBeUndefined();
    });

    it('checks both pages as the caller and keeps the drag position', async () => {
      const { controller, pageRepo, pageService, pageAccessService } =
        createSubject();
      pageRepo.findById
        .mockResolvedValueOnce(source)
        .mockResolvedValueOnce(parent);
      await controller.movePage(await parse(move), user, agentAccess);
      expect(pageAccessService.validateCanEdit.mock.calls).toEqual([
        [source, user],
        [parent, user],
      ]);
      expect(pageService.nextPagePosition).not.toHaveBeenCalled();
      expect(pageService.movePage).toHaveBeenCalledWith(move, source);
    });

    it.each([parent.id, null])(
      'appends under %s without a sort key',
      async (parentPageId) => {
        const { controller, pageRepo, pageService } = createSubject();
        pageRepo.findById
          .mockResolvedValueOnce(source)
          .mockResolvedValueOnce(parent);
        const dto = await parse({ pageId: source.id, parentPageId });
        await controller.movePage(dto, user, agentAccess);
        expect(pageService.nextPagePosition).toHaveBeenCalledWith(
          source.spaceId,
          parentPageId,
        );
        expect(pageService.movePage).toHaveBeenCalledWith(
          { pageId: source.id, parentPageId, position: 'a0001' },
          source,
        );
      },
    );

    it('reorders in place when the Agent omits the parent', async () => {
      const { controller, pageRepo, pageService } = createSubject();
      pageRepo.findById.mockResolvedValueOnce(source);
      const dto = await parse({ pageId: source.id, position: move.position });
      await controller.movePage(dto, user, agentAccess);
      expect(pageService.movePage).toHaveBeenCalledWith(
        { ...move, parentPageId: source.parentPageId },
        source,
      );
    });

    it('requires a destination and keeps the non-Agent position requirement', async () => {
      const { controller, pageService } = createSubject();
      await expect(
        controller.movePage({ pageId: source.id }, user, agentAccess),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        controller.movePage({ pageId: source.id, parentPageId: null }, user),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(pageService.movePage).not.toHaveBeenCalled();
    });

    it.each([{ position: null }, { position: 'bad' }, { parentPageId: '' }])(
      'rejects an invalid move parameter %j',
      async (params) => {
        await expect(parse({ ...move, ...params })).rejects.toBeInstanceOf(
          BadRequestException,
        );
      },
    );

    it('rejects a source outside the key scope', async () => {
      const { controller, pageRepo, pageService } = createSubject();
      pageRepo.findById.mockResolvedValue({ ...source, spaceId: 'space-2' });
      await expect(
        controller.movePage(move, user, agentAccess),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(pageService.movePage).not.toHaveBeenCalled();
    });

    it('rejects a cross-space parent even when both spaces are bound', async () => {
      const { controller, pageRepo, pageService } = createSubject();
      const access = { workspace, spaceIds: ['space-1', 'space-2'] } as never;
      pageRepo.findById
        .mockResolvedValueOnce(source)
        .mockResolvedValueOnce({ ...parent, spaceId: 'space-2' });
      await expect(
        controller.movePage(move, user, access),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(pageService.movePage).not.toHaveBeenCalled();
    });

    it.each(['space', 'source', 'parent'])(
      'honors denied %s edit access',
      async (denied) => {
        const {
          controller,
          pageRepo,
          pageService,
          spaceAbility,
          pageAccessService,
        } = createSubject();
        pageRepo.findById
          .mockResolvedValueOnce(source)
          .mockResolvedValueOnce(parent);
        if (denied === 'space') {
          spaceAbility.createForUser.mockResolvedValue({ cannot: () => true });
        } else {
          if (denied === 'parent')
            pageAccessService.validateCanEdit.mockResolvedValueOnce({});
          pageAccessService.validateCanEdit.mockRejectedValueOnce(
            new ForbiddenException(),
          );
        }
        await expect(
          controller.movePage(move, user, agentAccess),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(pageService.movePage).not.toHaveBeenCalled();
      },
    );
  });

  it('rejects deleting a page outside the Agent key spaces', async () => {
    const { controller, pageService, pageRepo, spaceAbility } = createSubject();
    pageRepo.findById.mockResolvedValue({
      id: 'page-1',
      spaceId: 'space-2',
      workspaceId: workspace.id,
    });

    await expect(
      controller.delete({ pageId: 'page-1' } as any, user, workspace, agentAccess),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(spaceAbility.createForUser).not.toHaveBeenCalled();
    expect(pageService.removePage).not.toHaveBeenCalled();
  });

  it('deletes a page inside the Agent key spaces after user checks', async () => {
    const { controller, pageService, pageRepo } = createSubject();
    pageRepo.findById.mockResolvedValue({
      id: 'page-1',
      spaceId: 'space-1',
      workspaceId: workspace.id,
    });

    await controller.delete({ pageId: 'page-1' } as any, user, workspace, agentAccess);
    expect(pageService.removePage).toHaveBeenCalledWith('page-1', user.id, workspace.id);
  });

  it('limits recent pages to the Agent key spaces when no space is given', async () => {
    const { controller, pageService } = createSubject();
    const pagination = new PaginationOptions();

    await controller.getRecentPages({} as any, pagination, user, agentAccess);
    expect(pageService.getRecentPages).toHaveBeenCalledWith(user.id, pagination, ['space-1']);
  });

  it('rejects recent pages for a space outside the Agent key spaces', async () => {
    const { controller, pageService } = createSubject();

    await expect(
      controller.getRecentPages(
        { spaceId: 'space-2' } as any,
        new PaginationOptions(),
        user,
        agentAccess,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(pageService.getRecentSpacePages).not.toHaveBeenCalled();
  });

  it('keeps recent pages unscoped without an Agent key', async () => {
    const { controller, pageService } = createSubject();
    const pagination = new PaginationOptions();

    await controller.getRecentPages({} as any, pagination, user);
    expect(pageService.getRecentPages).toHaveBeenCalledWith(user.id, pagination, undefined);
  });

  it('rejects search without spaceId instead of falling back to the personal space', async () => {
    const { controller, spaceAbility } = createSubject();
    const apiUser = withApiKeyAccess(user, {
      apiKeyId: 'key-1',
      personalSpaceId: 'personal-1',
    });

    await expect(
      controller.searchPersonalPages(
        { query: 'q', limit: 5 } as any,
        apiUser,
        workspace,
        agentAccess,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(spaceAbility.createForUser).not.toHaveBeenCalled();
  });
});
