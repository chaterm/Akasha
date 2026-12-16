import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Page, User } from '@akasha/db/types/entity.types';
import { PagePermissionRepo } from '@akasha/db/repos/page/page-permission.repo';
import SpaceAbilityFactory from '../../casl/abilities/space-ability.factory';
import {
  SpaceCaslAction,
  SpaceCaslSubject,
  hasAssignedPageAccess,
  canReadPageScope,
} from '../../casl/interfaces/space-ability.type';
import { SpaceRepo } from '@akasha/db/repos/space/space.repo';
import { UserRepo } from '@akasha/db/repos/user/user.repo';
import { UserType } from '../../../common/auth/user-type';
import { isUserDisabled } from '../../../common/helpers/utils';
import { UserRole } from '../../../common/helpers/types/permission';

@Injectable()
export class PageAccessService {
  constructor(
    private readonly pagePermissionRepo: PagePermissionRepo,
    private readonly spaceAbility: SpaceAbilityFactory,
    private readonly spaceRepo: SpaceRepo,
    private readonly userRepo: UserRepo,
  ) {}

  async assertPagePermissionsAvailable(page: Page): Promise<void> {
    const space = await this.spaceRepo.findById(page.spaceId, page.workspaceId);
    if (!space) {
      throw new NotFoundException('Space not found');
    }
    if (space.personalOwnerId && space.isDefaultPersonal === false) {
      throw new ForbiddenException(
        'Page permissions are unavailable in self-created private spaces',
      );
    }
  }

  async validateCanView(page: Page, user: User): Promise<void> {
    this.assertSameWorkspace(page, user);
    if (user.role === UserRole.OWNER) {
      return;
    }

    const ability = await this.spaceAbility.createForUser(user, page.spaceId);

    if (!canReadPageScope(ability)) {
      throw new ForbiddenException();
    }

    const canAccess = hasAssignedPageAccess(ability)
      ? (await this.pagePermissionRepo.canUserEditPage(user.id, page.id, true))
          .canAccess
      : await this.pagePermissionRepo.canUserAccessPage(user.id, page.id);
    if (!canAccess) {
      throw new ForbiddenException();
    }
  }

  async validateCanViewWithPermissions(
    page: Page,
    user: User,
  ): Promise<{
    canEdit: boolean;
    hasRestriction: boolean;
    assignedOnly?: true;
  }> {
    this.assertSameWorkspace(page, user);
    if (user.role === UserRole.OWNER) {
      const hasRestriction =
        await this.pagePermissionRepo.hasRestrictedAncestor(page.id);
      return { canEdit: true, hasRestriction };
    }

    const ability = await this.spaceAbility.createForUser(user, page.spaceId);

    if (!canReadPageScope(ability)) {
      throw new ForbiddenException();
    }

    const assignedOnly = hasAssignedPageAccess(ability);
    const { hasAnyRestriction, canAccess, canEdit } = assignedOnly
      ? await this.pagePermissionRepo.canUserEditPage(user.id, page.id, true)
      : await this.pagePermissionRepo.canUserEditPage(user.id, page.id);

    if ((hasAnyRestriction || assignedOnly) && !canAccess) {
      throw new ForbiddenException();
    }

    return {
      canEdit: hasAnyRestriction
        ? canEdit
        : ability.can(SpaceCaslAction.Edit, SpaceCaslSubject.Page),
      hasRestriction: hasAnyRestriction,
      ...(assignedOnly && { assignedOnly: true as const }),
    };
  }

  async validateCanReadSourceWithPermissions(
    page: Page,
    user: User,
  ): Promise<{
    canEdit: boolean;
    hasRestriction: boolean;
    assignedOnly?: true;
  }> {
    return this.validateCanViewWithPermissions(page, user);
  }

  async checkUserViewAccess(page: Page, userId: string) {
    const user = await this.userRepo.findById(userId, page.workspaceId);
    if (!user || user.deletedAt || user.userType !== UserType.NORMAL) {
      throw new NotFoundException('User not found');
    }
    if (isUserDisabled(user)) {
      return { canAccess: false, reason: 'user_disabled' } as const;
    }
    if (user.role === UserRole.OWNER) {
      return { canAccess: true } as const;
    }

    const noSpaceAccess = {
      canAccess: false,
      reason: 'space_access_required',
    } as const;
    let assignedOnly = false;
    try {
      const ability = await this.spaceAbility.createForUser(user, page.spaceId);
      if (!canReadPageScope(ability)) {
        return noSpaceAccess;
      }
      assignedOnly = hasAssignedPageAccess(ability);
    } catch (error) {
      if (error instanceof NotFoundException) {
        return noSpaceAccess;
      }
      throw error;
    }

    const restrictedPages =
      await this.pagePermissionRepo.findPagesBlockingAccess(user.id, page.id);
    if (
      assignedOnly &&
      !(await this.pagePermissionRepo.canUserEditPage(user.id, page.id, true))
        .canAccess &&
      restrictedPages.length === 0
    ) {
      restrictedPages.push({
        id: page.id,
        title: page.title,
        isAncestor: false,
      });
    }
    if (restrictedPages.length > 0) {
      return {
        canAccess: false,
        reason: 'page_restrictions',
        restrictedPages,
      } as const;
    }
    return { canAccess: true } as const;
  }

  async validateCanReadCitationSourceWithPermissions(
    page: Page,
    user: User,
  ): Promise<{
    canEdit: boolean;
    hasRestriction: boolean;
    assignedOnly?: true;
  }> {
    return this.validateCanViewWithPermissions(page, user);
  }

  async validateCanEdit(
    page: Pick<Page, 'id' | 'spaceId' | 'workspaceId'>,
    user: User,
  ): Promise<{ hasRestriction: boolean; assignedOnly?: true }> {
    this.assertSameWorkspace(page, user);
    if (user.role === UserRole.OWNER) {
      const hasRestriction =
        await this.pagePermissionRepo.hasRestrictedAncestor(page.id);
      return { hasRestriction };
    }

    const ability = await this.spaceAbility.createForUser(user, page.spaceId);

    if (!canReadPageScope(ability)) {
      throw new ForbiddenException();
    }

    const assignedOnly = hasAssignedPageAccess(ability);
    const { hasAnyRestriction, canEdit } = assignedOnly
      ? await this.pagePermissionRepo.canUserEditPage(user.id, page.id, true)
      : await this.pagePermissionRepo.canUserEditPage(user.id, page.id);

    if (hasAnyRestriction || assignedOnly) {
      if (!canEdit) {
        throw new ForbiddenException();
      }
    } else {
      if (ability.cannot(SpaceCaslAction.Edit, SpaceCaslSubject.Page)) {
        throw new ForbiddenException();
      }
    }

    return {
      hasRestriction: hasAnyRestriction,
      ...(assignedOnly && { assignedOnly: true as const }),
    };
  }

  async assertNotAssignedOnly(
    page: Pick<Page, 'spaceId' | 'workspaceId'>,
    user: User,
  ) {
    this.assertSameWorkspace(page, user);
    if (user.role === UserRole.OWNER) return;
    const ability = await this.spaceAbility.createForUser(user, page.spaceId);
    if (hasAssignedPageAccess(ability)) throw new ForbiddenException();
  }

  async validateCanComment(
    page: Page,
    user: User,
    workspaceId: string,
  ): Promise<void> {
    this.assertSameWorkspace(page, user);
    if (user.role === UserRole.OWNER) {
      return;
    }

    try {
      await this.validateCanEdit(page, user);
      return;
    } catch {
      // User cannot edit — check if reader commenting is enabled
    }

    await this.validateCanView(page, user);

    const space = await this.spaceRepo.findById(page.spaceId, workspaceId);
    const settings = space?.settings as Record<string, any> | null;
    if (!settings?.comments?.allowViewerComments) {
      throw new ForbiddenException();
    }
  }

  private assertSameWorkspace(
    page: Pick<Page, 'workspaceId'>,
    user: User,
  ): void {
    if (page.workspaceId !== user.workspaceId) {
      throw new NotFoundException('Page not found');
    }
  }
}
