jest.mock('../../collaboration/collaboration.gateway', () => ({
  CollaborationGateway: class CollaborationGateway {},
}));

import { ForbiddenException } from '@nestjs/common';
import { SpaceCaslAction } from '../casl/interfaces/space-ability.type';
import { McpService } from './mcp.service';

const user = { id: 'user-1', role: 'member', workspaceId: 'workspace-1' };
const ctx = { user, workspace: { id: user.workspaceId } };
const parentPage = {
  id: 'page-1',
  spaceId: 'space-1',
  workspaceId: user.workspaceId,
  parentPageId: 'unshared-page',
};

function subject() {
  const service = Object.create(McpService.prototype) as any;
  const pageAccessService = {
    validateCanView: jest.fn(),
    validateCanViewWithPermissions: jest.fn().mockResolvedValue({
      canEdit: true,
      hasRestriction: true,
      assignedOnly: true,
    }),
    validateCanEdit: jest.fn().mockResolvedValue({
      hasRestriction: true,
      assignedOnly: true,
    }),
    assertNotAssignedOnly: jest
      .fn()
      .mockRejectedValue(new ForbiddenException()),
  };
  const pageService = {
    create: jest.fn(),
    getSidebarPages: jest.fn().mockResolvedValue({ items: [] }),
  };
  const pagePermissionRepo = {
    getAssignedPageParentId: jest.fn().mockResolvedValue(null),
  };
  Object.assign(service, {
    pageAccessService,
    pageService,
    pagePermissionRepo,
    pageRepo: { findById: jest.fn().mockResolvedValue(parentPage) },
    spaceAbility: {
      createForUser: jest.fn().mockResolvedValue({
        can: (action: SpaceCaslAction) =>
          action === SpaceCaslAction.ReadAssigned,
      }),
    },
  });
  return { service, pageService, pageAccessService, pagePermissionRepo };
}

describe('MCP collaborative access', () => {
  it('returns edit permission without exposing an unshared parent', async () => {
    const { service, pageAccessService } = subject();
    await expect(
      service.getPage(ctx, { pageId: parentPage.id }),
    ).resolves.toMatchObject({
      parentPageId: null,
      permissions: { canEdit: true, assignedOnly: true },
    });
    expect(
      pageAccessService.validateCanViewWithPermissions,
    ).toHaveBeenCalledWith(parentPage, user);
  });

  it('keeps the parent link when the page inherits access from its parent', async () => {
    const { service, pagePermissionRepo } = subject();
    pagePermissionRepo.getAssignedPageParentId.mockResolvedValue(
      parentPage.parentPageId,
    );
    await expect(
      service.getPage(ctx, { pageId: parentPage.id }),
    ).resolves.toMatchObject({
      parentPageId: parentPage.parentPageId,
    });
    expect(pagePermissionRepo.getAssignedPageParentId).toHaveBeenCalledWith(
      user.id,
      parentPage.parentPageId,
    );
  });

  it('uses the scoped child listing only after authorizing the parent', async () => {
    const { service, pageService, pageAccessService } = subject();
    await service.listChildPages(ctx, { pageId: parentPage.id, limit: 10 });
    expect(pageService.getSidebarPages).toHaveBeenCalledWith(
      parentPage.spaceId,
      expect.objectContaining({ limit: 10 }),
      parentPage.id,
      user.id,
      false,
      true,
    );
    pageService.getSidebarPages.mockClear();
    pageAccessService.validateCanView.mockRejectedValue(
      new ForbiddenException(),
    );
    await expect(
      service.listChildPages(ctx, { pageId: parentPage.id }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(pageService.getSidebarPages).not.toHaveBeenCalled();
  });

  it('does not turn an authorized edit grant into child creation access', async () => {
    const { service, pageService } = subject();
    await expect(
      service.createPage(ctx, {
        spaceId: parentPage.spaceId,
        parentPageId: parentPage.id,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(pageService.create).not.toHaveBeenCalled();
  });
});
