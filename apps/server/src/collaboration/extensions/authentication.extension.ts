import {
  Connection,
  Extension,
  onAuthenticatePayload,
} from '@hocuspocus/server';
import {
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { TokenService } from '../../core/auth/services/token.service';
import { UserRepo } from '@akasha/db/repos/user/user.repo';
import { PageRepo } from '@akasha/db/repos/page/page.repo';
import { SpaceMemberRepo } from '@akasha/db/repos/space/space-member.repo';
import { PagePermissionRepo } from '@akasha/db/repos/page/page-permission.repo';
import { findHighestUserSpaceRole } from '@akasha/db/repos/space/utils';
import {
  isWorkspaceAdmin,
  SpaceRole,
  UserRole,
} from '../../common/helpers/types/permission';
import { isUserDisabled } from '../../common/helpers';
import { getPageId } from '../collaboration.util';
import type { User } from '@akasha/db/types/entity.types';
import { JwtCollabPayload, JwtType } from '../../core/auth/dto/jwt-payload';

@Injectable()
export class AuthenticationExtension implements Extension {
  private readonly logger = new Logger(AuthenticationExtension.name);

  constructor(
    private tokenService: TokenService,
    private userRepo: UserRepo,
    private pageRepo: PageRepo,
    private readonly spaceMemberRepo: SpaceMemberRepo,
    private readonly pagePermissionRepo: PagePermissionRepo,
  ) {}

  async onAuthenticate(data: onAuthenticatePayload) {
    const { documentName, token, requestParameters } = data;
    const pageId = getPageId(documentName);

    let jwtPayload: JwtCollabPayload;

    try {
      jwtPayload = await this.tokenService.verifyJwt(token, JwtType.COLLAB);
    } catch (error) {
      throw new UnauthorizedException('Invalid collab token');
    }

    const userId = jwtPayload.sub;
    const workspaceId = jwtPayload.workspaceId;

    const user = await this.userRepo.findById(userId, workspaceId);

    if (!user) {
      throw new UnauthorizedException();
    }

    if (isUserDisabled(user)) {
      throw new UnauthorizedException();
    }

    const result = await this.pageConnectionAccess(pageId, user, workspaceId);
    const explicitReadOnly = requestParameters.get('readOnly') === 'true';
    data.connectionConfig.readOnly ||= explicitReadOnly || result.readOnly;
    return {
      user,
      spaceId: result.spaceId,
      assignedOnly: result.assignedOnly,
      explicitReadOnly,
    };
  }

  async recheckConnection(connection: Connection) {
    const context = connection.context;
    connection.readOnly = true;
    try {
      const result = await this.pageConnectionAccess(
        getPageId(connection.document.name),
        context.user,
        context.user.workspaceId,
      );
      context.spaceId = result.spaceId;
      context.assignedOnly = result.assignedOnly;
      connection.readOnly = context.explicitReadOnly || result.readOnly;
    } catch {
      connection.close();
    }
  }

  private async pageConnectionAccess(
    pageId: string,
    user: User,
    workspaceId: string,
  ) {
    const page = await this.pageRepo.findById(pageId);
    if (!page || page.workspaceId !== workspaceId) {
      throw new NotFoundException('Page not found');
    }

    if (user.role === UserRole.OWNER) {
      return {
        spaceId: page.spaceId,
        assignedOnly: false,
        readOnly: Boolean(page.deletedAt),
      };
    }

    const userSpaceRole = isWorkspaceAdmin(user.role)
      ? SpaceRole.ADMIN
      : findHighestUserSpaceRole(
          await this.spaceMemberRepo.getUserSpaceRoles(user.id, page.spaceId),
        );

    if (!userSpaceRole) {
      this.logger.warn(
        { userId: user.id, pageId },
        'Collab access denied: no space role',
      );
      throw new UnauthorizedException();
    }

    const assignedOnly = userSpaceRole === SpaceRole.COLLABORATOR;
    const { hasAnyRestriction, canAccess, canEdit } = assignedOnly
      ? await this.pagePermissionRepo.canUserEditPage(user.id, page.id, true)
      : await this.pagePermissionRepo.canUserEditPage(user.id, page.id);

    if (hasAnyRestriction || assignedOnly) {
      if (!canAccess) {
        this.logger.warn(
          { userId: user.id, pageId },
          'Collab access denied: page restriction',
        );
        throw new UnauthorizedException();
      }
    }
    return {
      spaceId: page.spaceId,
      assignedOnly,
      readOnly:
        Boolean(page.deletedAt) ||
        (hasAnyRestriction || assignedOnly
          ? !canEdit
          : userSpaceRole === SpaceRole.READER),
    };
  }
}
