import { withApiKeyAccess } from '../../../common/auth/api-key-access';
import { UserRole } from '../../../common/helpers/types/permission';
import { PageAccessService } from './page-access.service';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { SpaceCaslAction } from '../../casl/interfaces/space-ability.type';
import { UserType } from '../../../common/auth/user-type';

describe('PageAccessService API key policy', () => {
  const page = {
    id: 'page-1',
    workspaceId: 'workspace-1',
    spaceId: 'shared-1',
  } as any;
  const apiUser = withApiKeyAccess(
    { id: 'user-1', workspaceId: 'workspace-1', role: UserRole.MEMBER } as any,
    { apiKeyId: 'key-1', personalSpaceId: 'personal-1' },
  );

  const createService = () => {
    const pagePermissionRepo = {
      hasRestrictedAncestor: jest.fn(),
      findPagesBlockingAccess: jest.fn().mockResolvedValue([]),
      canUserEditPage: jest.fn().mockResolvedValue({
        hasAnyRestriction: true,
        canAccess: true,
        canEdit: true,
      }),
    };
    const spaceAbility = {
      createForUser: jest.fn().mockResolvedValue({
        can: jest.fn().mockReturnValue(true),
        cannot: jest.fn().mockReturnValue(false),
      }),
    };
    const spaceRepo = { findById: jest.fn() };
    const userRepo = {
      findById: jest
        .fn()
        .mockResolvedValue({ ...apiUser, userType: UserType.NORMAL }),
    };
    return {
      service: new PageAccessService(
        pagePermissionRepo as any,
        spaceAbility as any,
        spaceRepo as any,
        userRepo as any,
      ),
      pagePermissionRepo,
      spaceAbility,
      userRepo,
    };
  };

  it('rejects an unshared page for an assigned-only member, even without restrictions', async () => {
    const { service, spaceAbility, pagePermissionRepo } = createService();
    spaceAbility.createForUser.mockResolvedValue({
      can: (action: SpaceCaslAction) => action === SpaceCaslAction.ReadAssigned,
    });
    pagePermissionRepo.canUserEditPage.mockResolvedValue({
      hasAnyRestriction: false,
      canAccess: false,
      canEdit: false,
    });
    await expect(service.validateCanView(page, apiUser)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      service.validateCanViewWithPermissions(page, apiUser),
    ).rejects.toThrow(ForbiddenException);
    await expect(service.validateCanEdit(page, apiUser)).rejects.toThrow(
      ForbiddenException,
    );
    expect(pagePermissionRepo.canUserEditPage).toHaveBeenCalledWith(
      apiUser.id,
      page.id,
      true,
    );
  });

  it('allows an assigned-only member to edit a directly granted page but not manage it', async () => {
    const { service, spaceAbility } = createService();
    spaceAbility.createForUser.mockResolvedValue({
      can: (action: SpaceCaslAction) => action === SpaceCaslAction.ReadAssigned,
    });
    await expect(
      service.validateCanViewWithPermissions(page, apiUser),
    ).resolves.toMatchObject({ canEdit: true, assignedOnly: true });
    await expect(service.validateCanEdit(page, apiUser)).resolves.toMatchObject(
      { hasRestriction: true },
    );
    await expect(service.assertNotAssignedOnly(page, apiUser)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('checks access as the selected workspace user and returns every blocking page', async () => {
    const { service, pagePermissionRepo, userRepo } = createService();
    const restrictedPages = [
      { id: 'root', title: 'Root', isAncestor: true },
      { id: page.id, title: 'Target', isAncestor: false },
    ];
    pagePermissionRepo.findPagesBlockingAccess.mockResolvedValue(
      restrictedPages,
    );

    await expect(
      service.checkUserViewAccess(page, apiUser.id),
    ).resolves.toEqual({
      canAccess: false,
      reason: 'page_restrictions',
      restrictedPages,
    });
    expect(userRepo.findById).toHaveBeenCalledWith(
      apiUser.id,
      page.workspaceId,
    );
    expect(pagePermissionRepo.findPagesBlockingAccess).toHaveBeenCalledWith(
      apiUser.id,
      page.id,
    );
  });

  it('reports lack of space permissions before checking page restrictions', async () => {
    const { service, spaceAbility, pagePermissionRepo } = createService();
    spaceAbility.createForUser.mockRejectedValue(new NotFoundException());

    await expect(
      service.checkUserViewAccess(page, apiUser.id),
    ).resolves.toEqual({
      canAccess: false,
      reason: 'space_access_required',
    });
    expect(pagePermissionRepo.findPagesBlockingAccess).not.toHaveBeenCalled();
  });

  it('allows workspace owners and reports deactivated accounts', async () => {
    const { service, userRepo, spaceAbility } = createService();
    const owner = {
      ...apiUser,
      userType: UserType.NORMAL,
      role: UserRole.OWNER,
    };
    userRepo.findById.mockResolvedValueOnce(owner);
    userRepo.findById.mockResolvedValueOnce({
      ...owner,
      deactivatedAt: new Date(),
    });

    await expect(
      service.checkUserViewAccess(page, apiUser.id),
    ).resolves.toEqual({ canAccess: true });
    await expect(
      service.checkUserViewAccess(page, apiUser.id),
    ).resolves.toEqual({
      canAccess: false,
      reason: 'user_disabled',
    });
    expect(spaceAbility.createForUser).not.toHaveBeenCalled();
  });

  it('allows editing a shared-space page when the API key owner has page-level writer access', async () => {
    const { service, pagePermissionRepo } = createService();

    await expect(service.validateCanEdit(page, apiUser)).resolves.toEqual({
      hasRestriction: true,
    });
    expect(pagePermissionRepo.canUserEditPage).toHaveBeenCalledWith(
      'user-1',
      'page-1',
    );
  });

  it('reports shared-space pages as editable when the API key owner has edit access', async () => {
    const { service } = createService();

    await expect(
      service.validateCanViewWithPermissions(page, apiUser),
    ).resolves.toEqual({ canEdit: true, hasRestriction: true });
  });

  it('uses the same permissions for citation source reads', async () => {
    const { service } = createService();

    await expect(
      service.validateCanReadCitationSourceWithPermissions(page, apiUser),
    ).resolves.toEqual({ canEdit: true, hasRestriction: true });
  });

  it('allows reading shared-space source content through ordinary Page visibility', async () => {
    const { service, spaceAbility, pagePermissionRepo } = createService();

    await expect(
      service.validateCanReadSourceWithPermissions(page, apiUser),
    ).resolves.toEqual({ canEdit: true, hasRestriction: true });

    expect(spaceAbility.createForUser).toHaveBeenCalledWith(
      apiUser,
      'shared-1',
    );
    expect(pagePermissionRepo.canUserEditPage).toHaveBeenCalledWith(
      'user-1',
      'page-1',
    );
  });

  it('allows reading source content from the API key personal space', async () => {
    const { service } = createService();
    const personalPage = { ...page, spaceId: 'personal-1' };

    await expect(
      service.validateCanReadSourceWithPermissions(personalPage, apiUser),
    ).resolves.toEqual({ canEdit: true, hasRestriction: true });
  });

  it.each([true, false])(
    'reports the actual restriction state (%s) for workspace owners',
    async (hasRestriction) => {
      const { service, pagePermissionRepo, spaceAbility } = createService();
      const owner = { ...apiUser, role: UserRole.OWNER };
      pagePermissionRepo.hasRestrictedAncestor.mockResolvedValue(
        hasRestriction,
      );

      await expect(
        service.validateCanReadSourceWithPermissions(page, owner),
      ).resolves.toEqual({ canEdit: true, hasRestriction });
      await expect(service.validateCanEdit(page, owner)).resolves.toEqual({
        hasRestriction,
      });
      expect(spaceAbility.createForUser).not.toHaveBeenCalled();
    },
  );

  it('requires pages to belong to the caller workspace before applying owner permissions', async () => {
    const { service, pagePermissionRepo, spaceAbility } = createService();
    const owner = {
      ...apiUser,
      role: UserRole.OWNER,
      workspaceId: 'workspace-2',
    };

    await expect(service.validateCanView(page, owner)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      service.validateCanReadSourceWithPermissions(page, owner),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.validateCanEdit(page, owner)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      service.validateCanComment(page, owner, owner.workspaceId),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(pagePermissionRepo.hasRestrictedAncestor).not.toHaveBeenCalled();
    expect(spaceAbility.createForUser).not.toHaveBeenCalled();
  });
});
