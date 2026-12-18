import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { User, Workspace } from '@akasha/db/types/entity.types';
import { UserRole } from '../../common/helpers/types/permission';
import { ShareController } from './share.controller';

describe('ShareController sharing management', () => {
  const workspace = { id: 'workspace-1' } as Workspace;
  const owner = { id: 'owner-1', role: UserRole.OWNER } as User;
  const share = { id: 'share-1', pageId: 'page-1', workspaceId: workspace.id };
  const page = { id: share.pageId, workspaceId: workspace.id };
  const dto = {
    shareId: 'share-key',
    pageId: page.id,
    includeSubPages: true,
    searchIndexing: false,
  };

  function createSubject() {
    const shareRepo = {
      findById: jest.fn().mockResolvedValue(share),
      deleteShare: jest.fn(),
    };
    const pageRepo = { findById: jest.fn().mockResolvedValue(page) };
    const pageAccessService = {
      validateCanEdit: jest.fn().mockResolvedValue({ hasRestriction: false }),
    };
    const shareService = { updateShare: jest.fn() };
    const controller = new ShareController(
      shareService as never,
      shareRepo as never,
      pageRepo as never,
      {} as never,
      pageAccessService as never,
      {} as never,
      { log: jest.fn() } as never,
    );

    return { controller, shareRepo, pageRepo, pageAccessService, shareService };
  }

  it.each(['update', 'delete'] as const)(
    'scopes %s to the current workspace before checking edit permissions',
    async (operation) => {
      const { controller, shareRepo, pageRepo, pageAccessService } =
        createSubject();
      shareRepo.findById.mockImplementation(async (_, options) =>
        options?.workspaceId === workspace.id ? undefined : share,
      );

      await expect(
        controller[operation](dto, owner, workspace),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(shareRepo.findById).toHaveBeenCalledWith(dto.shareId, {
        workspaceId: workspace.id,
      });
      expect(pageRepo.findById).not.toHaveBeenCalled();
      expect(pageAccessService.validateCanEdit).not.toHaveBeenCalled();
    },
  );

  it.each(['update', 'delete'] as const)(
    'requires the shared page to be in the same workspace for %s',
    async (operation) => {
      const { controller, pageRepo, pageAccessService } = createSubject();
      pageRepo.findById.mockImplementation(async (_, options) =>
        options?.workspaceId === workspace.id ? undefined : page,
      );

      await expect(
        controller[operation](dto, owner, workspace),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(pageRepo.findById).toHaveBeenCalledWith(share.pageId, {
        workspaceId: workspace.id,
      });
      expect(pageAccessService.validateCanEdit).not.toHaveBeenCalled();
    },
  );

  it.each(['update', 'delete'] as const)(
    'refuses to %s public shares with an assigned-only page edit grant',
    async (operation) => {
      const { controller, pageAccessService, shareService, shareRepo } =
        createSubject();
      pageAccessService.validateCanEdit.mockResolvedValue({
        assignedOnly: true,
        hasRestriction: true,
      });
      const editor = { id: 'editor-1', role: UserRole.MEMBER } as User;
      await expect(
        controller[operation](dto, editor, workspace),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(shareService.updateShare).not.toHaveBeenCalled();
      expect(shareRepo.deleteShare).not.toHaveBeenCalled();
    },
  );

  it.each(['update', 'delete'] as const)(
    'requires page edit permission for %s',
    async (operation) => {
      const { controller, pageAccessService, shareService, shareRepo } =
        createSubject();
      const editor = { id: 'editor-1', role: UserRole.MEMBER } as User;
      pageAccessService.validateCanEdit.mockRejectedValueOnce(
        new ForbiddenException(),
      );

      await expect(
        controller[operation](dto, editor, workspace),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(pageAccessService.validateCanEdit).toHaveBeenCalledWith(
        page,
        editor,
      );
      expect(shareService.updateShare).not.toHaveBeenCalled();
      expect(shareRepo.deleteShare).not.toHaveBeenCalled();

      await controller[operation](dto, editor, workspace);
      if (operation === 'update') {
        expect(shareService.updateShare).toHaveBeenCalledWith(share.id, dto);
      } else {
        expect(shareRepo.deleteShare).toHaveBeenCalledWith(share.id);
      }
    },
  );
});
