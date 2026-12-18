import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PaginationOptions } from '@akasha/db/pagination/pagination-options';
import { KyselyDB, KyselyTransaction } from '@akasha/db/types/kysely.types';
import { SpaceMemberRepo } from '@akasha/db/repos/space/space-member.repo';
import { SpaceListOptions } from '@akasha/db/repos/space/types';
import { GroupUserRepo } from '@akasha/db/repos/group/group-user.repo';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { SPACE_ACCESS_CHANGED } from '../../../common/events/space-access-events';
import { AddSpaceMembersDto } from '../dto/add-space-members.dto';
import { InjectKysely } from 'nestjs-kysely';
import { Space, SpaceMember, User } from '@akasha/db/types/entity.types';
import { SpaceRepo } from '@akasha/db/repos/space/space.repo';
import { RemoveSpaceMemberDto } from '../dto/remove-space-member.dto';
import { UpdateSpaceMemberRoleDto } from '../dto/update-space-member-role.dto';
import { SpaceRole } from '../../../common/helpers/types/permission';
import { CursorPaginationResult } from '@akasha/db/pagination/cursor-pagination';
import { WatcherRepo } from '@akasha/db/repos/watcher/watcher.repo';
import { FavoriteRepo } from '@akasha/db/repos/favorite/favorite.repo';
import { executeTx } from '@akasha/db/utils';
import { AuditEvent, AuditResource } from '../../../common/events/audit-events';
import {
  AUDIT_SERVICE,
  IAuditService,
} from '../../../integrations/audit/audit.service';
import { UserType } from '../../../common/auth/user-type';
import { ErrorCode, errorBody } from '../../../common/errors/error-codes';

@Injectable()
export class SpaceMemberService {
  constructor(
    private spaceMemberRepo: SpaceMemberRepo,
    private groupUserRepo: GroupUserRepo,
    private spaceRepo: SpaceRepo,
    private watcherRepo: WatcherRepo,
    private favoriteRepo: FavoriteRepo,
    @InjectKysely() private readonly db: KyselyDB,
    @Inject(AUDIT_SERVICE) private readonly auditService: IAuditService,
    private readonly events: EventEmitter2,
  ) {}

  async addUserToSpace(
    userId: string,
    spaceId: string,
    role: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<void> {
    await this.spaceMemberRepo.insertSpaceMember(
      {
        userId: userId,
        spaceId: spaceId,
        role: role,
      },
      trx,
    );
  }

  async removeUserFromNonPersonalSpaces(
    userId: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<void> {
    await this.spaceMemberRepo.removeUserFromNonPersonalSpaces(
      userId,
      workspaceId,
      trx,
    );
  }

  async addGroupToSpace(
    groupId: string,
    spaceId: string,
    role: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<void> {
    await this.spaceMemberRepo.insertSpaceMember(
      {
        groupId: groupId,
        spaceId: spaceId,
        role: role,
      },
      trx,
    );
  }

  async getSpaceMembers(
    spaceId: string,
    workspaceId: string,
    pagination: PaginationOptions,
  ): Promise<CursorPaginationResult<any>> {
    const space = await this.spaceRepo.findById(spaceId, workspaceId);
    if (!space) {
      throw new NotFoundException('Space not found');
    }

    return await this.spaceMemberRepo.getSpaceMembersPaginated(
      space.id,
      pagination,
      this.isPrivateSpace(space) ? space.personalOwnerId : undefined,
    );
  }

  async addMembersToSpaceBatch(
    dto: AddSpaceMembersDto,
    authUser: User,
    workspaceId: string,
  ): Promise<void> {
    const space = await this.spaceRepo.findById(dto.spaceId, workspaceId);
    if (!space) {
      throw new NotFoundException('Space not found');
    }
    this.assertMembersEditable(space);
    this.assertRoleAvailable(space, dto.role);

    const validUsersQuery = this.db
      .selectFrom('users')
      .select(['id', 'name'])
      .where('users.id', 'in', dto.userIds)
      .where('users.workspaceId', '=', workspaceId)
      .where('users.userType', '=', UserType.NORMAL)
      // using this because we can not use easily use onConflict with two unique indexes.
      .where(({ not, exists, selectFrom }) =>
        not(
          exists(
            selectFrom('spaceMembers')
              .select('id')
              .whereRef('spaceMembers.userId', '=', 'users.id')
              .where('spaceMembers.spaceId', '=', dto.spaceId),
          ),
        ),
      );

    const validGroupsQuery = this.db
      .selectFrom('groups')
      .select(['id', 'name'])
      .where('groups.id', 'in', dto.groupIds)
      .where('groups.workspaceId', '=', workspaceId)
      .where(({ not, exists, selectFrom }) =>
        not(
          exists(
            selectFrom('spaceMembers')
              .select('id')
              .whereRef('spaceMembers.groupId', '=', 'groups.id')
              .where('spaceMembers.spaceId', '=', dto.spaceId),
          ),
        ),
      );

    let validUsers = [],
      validGroups = [];
    if (dto.userIds && dto.userIds.length > 0) {
      validUsers = await validUsersQuery.execute();
    }
    if (dto.groupIds && dto.groupIds.length > 0) {
      validGroups = await validGroupsQuery.execute();
    }

    const usersToAdd = [];
    for (const user of validUsers) {
      usersToAdd.push({
        spaceId: dto.spaceId,
        userId: user.id,
        role: dto.role,
        addedById: authUser.id,
      });
    }

    const groupsToAdd = [];
    for (const group of validGroups) {
      groupsToAdd.push({
        spaceId: dto.spaceId,
        groupId: group.id,
        role: dto.role,
        addedById: authUser.id,
      });
    }

    const membersToAdd = [...usersToAdd, ...groupsToAdd];

    if (membersToAdd.length > 0) {
      await this.spaceMemberRepo.insertSpaceMember(membersToAdd);

      for (const user of validUsers) {
        this.auditService.log({
          event: AuditEvent.SPACE_MEMBER_ADDED,
          resourceType: AuditResource.SPACE_MEMBER,
          resourceId: dto.spaceId,
          spaceId: dto.spaceId,
          changes: {
            after: { role: dto.role },
          },
          metadata: {
            spaceId: dto.spaceId,
            spaceName: space.name,
            userId: user.id,
            userName: user.name,
            memberType: 'user',
          },
        });
      }

      for (const group of validGroups) {
        this.auditService.log({
          event: AuditEvent.SPACE_MEMBER_ADDED,
          resourceType: AuditResource.SPACE_MEMBER,
          resourceId: dto.spaceId,
          spaceId: dto.spaceId,
          changes: {
            after: { role: dto.role },
          },
          metadata: {
            spaceId: dto.spaceId,
            spaceName: space.name,
            groupId: group.id,
            groupName: group.name,
            memberType: 'group',
          },
        });
      }
    }
  }

  async removeMemberFromSpace(
    dto: RemoveSpaceMemberDto,
    workspaceId: string,
  ): Promise<void> {
    const space = await this.spaceRepo.findById(dto.spaceId, workspaceId);
    if (!space) {
      throw new NotFoundException('Space not found');
    }
    this.assertMembersEditable(space);
    if (dto.userId && space.personalOwnerId === dto.userId) {
      throw new BadRequestException(
        errorBody(
          ErrorCode.PERSONAL_SPACE_PROTECTED,
          'The personal space owner cannot be removed',
        ),
      );
    }
    if (dto.userId) {
      await this.assertNormalUser(dto.userId, workspaceId);
    }

    let spaceMember: SpaceMember = null;

    if (dto.userId) {
      spaceMember = await this.spaceMemberRepo.getSpaceMemberByTypeId(
        dto.spaceId,
        {
          userId: dto.userId,
        },
      );
    } else if (dto.groupId) {
      spaceMember = await this.spaceMemberRepo.getSpaceMemberByTypeId(
        dto.spaceId,
        {
          groupId: dto.groupId,
        },
      );
    } else {
      throw new BadRequestException(
        'Please provide a valid userId or groupId to remove',
      );
    }

    if (!spaceMember) {
      throw new NotFoundException('Space membership not found');
    }

    if (spaceMember.role === SpaceRole.ADMIN) {
      await this.validateLastAdmin(dto.spaceId);
    }

    let affectedUserIds: string[] = [];
    if (dto.userId) {
      affectedUserIds = [dto.userId];
    } else if (dto.groupId) {
      affectedUserIds = await this.groupUserRepo.getUserIdsByGroupId(
        dto.groupId,
      );
    }

    await executeTx(this.db, async (trx) => {
      await this.spaceMemberRepo.removeSpaceMemberById(
        spaceMember.id,
        dto.spaceId,
        { trx },
      );

      await this.watcherRepo.deleteByUsersWithoutSpaceAccess(
        affectedUserIds,
        dto.spaceId,
        { trx },
      );

      await this.favoriteRepo.deleteByUsersWithoutSpaceAccess(
        affectedUserIds,
        dto.spaceId,
        { trx },
      );
    });

    if (affectedUserIds.length) {
      await this.events.emitAsync(SPACE_ACCESS_CHANGED, {
        spaceId: dto.spaceId,
        userIds: affectedUserIds,
      });
    }

    this.auditService.log({
      event: AuditEvent.SPACE_MEMBER_REMOVED,
      resourceType: AuditResource.SPACE_MEMBER,
      resourceId: dto.spaceId,
      spaceId: dto.spaceId,
      changes: {
        before: { role: spaceMember.role },
      },
      metadata: {
        spaceId: dto.spaceId,
        spaceName: space.name,
        userId: spaceMember.userId,
        groupId: spaceMember.groupId,
        memberType: spaceMember.userId ? 'user' : 'group',
      },
    });
  }

  async updateSpaceMemberRole(
    dto: UpdateSpaceMemberRoleDto,
    workspaceId: string,
  ): Promise<void> {
    const space = await this.spaceRepo.findById(dto.spaceId, workspaceId);
    if (!space) {
      throw new NotFoundException('Space not found');
    }
    this.assertMembersEditable(space);
    this.assertRoleAvailable(space, dto.role);
    if (
      dto.userId &&
      space.personalOwnerId === dto.userId &&
      dto.role !== SpaceRole.ADMIN
    ) {
      throw new BadRequestException(
        errorBody(
          ErrorCode.PERSONAL_SPACE_PROTECTED,
          'The personal space owner must remain an admin',
        ),
      );
    }
    if (dto.userId) {
      await this.assertNormalUser(dto.userId, workspaceId);
    }

    let spaceMember: SpaceMember = null;

    if (dto.userId) {
      spaceMember = await this.spaceMemberRepo.getSpaceMemberByTypeId(
        dto.spaceId,
        {
          userId: dto.userId,
        },
      );
    } else if (dto.groupId) {
      spaceMember = await this.spaceMemberRepo.getSpaceMemberByTypeId(
        dto.spaceId,
        {
          groupId: dto.groupId,
        },
      );
    } else {
      throw new BadRequestException(
        'Please provide a valid userId or groupId to remove',
      );
    }

    if (!spaceMember) {
      throw new NotFoundException('Space membership not found');
    }

    if (spaceMember.role === dto.role) {
      return;
    }

    if (spaceMember.role === SpaceRole.ADMIN) {
      await this.validateLastAdmin(dto.spaceId);
    }

    await this.spaceMemberRepo.updateSpaceMember(
      { role: dto.role },
      spaceMember.id,
      dto.spaceId,
    );

    const userIds = dto.userId
      ? [dto.userId]
      : await this.groupUserRepo.getUserIdsByGroupId(dto.groupId);
    if (userIds.length)
      await this.events.emitAsync(SPACE_ACCESS_CHANGED, {
        spaceId: dto.spaceId,
        userIds,
      });

    this.auditService.log({
      event: AuditEvent.SPACE_MEMBER_ROLE_CHANGED,
      resourceType: AuditResource.SPACE_MEMBER,
      resourceId: dto.spaceId,
      spaceId: dto.spaceId,
      changes: {
        before: { role: spaceMember.role },
        after: { role: dto.role },
      },
      metadata: {
        spaceId: dto.spaceId,
        spaceName: space.name,
        userId: spaceMember.userId,
        groupId: spaceMember.groupId,
        memberType: spaceMember.userId ? 'user' : 'group',
      },
    });
  }

  async validateLastAdmin(spaceId: string): Promise<void> {
    const spaceOwnerCount = await this.spaceMemberRepo.roleCountBySpaceId(
      SpaceRole.ADMIN,
      spaceId,
    );
    if (spaceOwnerCount === 1) {
      throw new BadRequestException(
        errorBody(
          ErrorCode.SPACE_LAST_ADMIN,
          'There must be at least one space admin with full access',
        ),
      );
    }
  }

  private isPrivateSpace(space: Space): boolean {
    return Boolean(space.personalOwnerId && !space.isDefaultPersonal);
  }

  private assertMembersEditable(space: Space): void {
    if (this.isPrivateSpace(space)) {
      throw new ForbiddenException('Private space members are read-only');
    }
  }

  private assertRoleAvailable(space: Space, role: string) {
    if (role === SpaceRole.COLLABORATOR && space.personalOwnerId) {
      throw new BadRequestException(
        'Collaborative access is only available in public spaces',
      );
    }
  }

  private async assertNormalUser(
    userId: string,
    workspaceId: string,
  ): Promise<void> {
    const user = await this.db
      .selectFrom('users')
      .select(['id', 'userType'])
      .where('id', '=', userId)
      .where('workspaceId', '=', workspaceId)
      .executeTakeFirst();
    if (!user || user.userType !== UserType.NORMAL) {
      throw new BadRequestException('Agent users are system managed');
    }
  }

  async getUserSpaces(
    userId: string,
    pagination: SpaceListOptions,
    allowedSpaceIds?: string[],
  ): Promise<CursorPaginationResult<Space>> {
    return this.spaceMemberRepo.getUserSpaces(
      userId,
      pagination,
      allowedSpaceIds,
    );
  }
}
