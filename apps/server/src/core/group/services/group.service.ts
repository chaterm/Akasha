import {
  BadRequestException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CreateGroupDto, DefaultGroup } from '../dto/create-group.dto';
import { PaginationOptions } from '@akasha/db/pagination/pagination-options';
import { UpdateGroupDto } from '../dto/update-group.dto';
import { KyselyDB, KyselyTransaction } from '@akasha/db/types/kysely.types';
import { GroupRepo } from '@akasha/db/repos/group/group.repo';
import { GroupUserRepo } from '@akasha/db/repos/group/group-user.repo';
import { SpaceMemberRepo } from '@akasha/db/repos/space/space-member.repo';
import { Group, InsertableGroup, User } from '@akasha/db/types/entity.types';
import { CursorPaginationResult } from '@akasha/db/pagination/cursor-pagination';
import { GroupUserService } from './group-user.service';
import { WatcherRepo } from '@akasha/db/repos/watcher/watcher.repo';
import { FavoriteRepo } from '@akasha/db/repos/favorite/favorite.repo';
import { executeTx } from '@akasha/db/utils';
import { InjectKysely } from 'nestjs-kysely';
import { AuditEvent, AuditResource } from '../../../common/events/audit-events';
import { diffAuditTrackedFields } from '../../../common/helpers';
import {
  AUDIT_SERVICE,
  IAuditService,
} from '../../../integrations/audit/audit.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { SPACE_ACCESS_CHANGED } from '../../../common/events/space-access-events';
import { ErrorCode, errorBody } from '../../../common/errors/error-codes';

@Injectable()
export class GroupService {
  constructor(
    private groupRepo: GroupRepo,
    private groupUserRepo: GroupUserRepo,
    private spaceMemberRepo: SpaceMemberRepo,
    @Inject(forwardRef(() => GroupUserService))
    private groupUserService: GroupUserService,
    private readonly watcherRepo: WatcherRepo,
    private readonly favoriteRepo: FavoriteRepo,
    @InjectKysely() private readonly db: KyselyDB,
    @Inject(AUDIT_SERVICE) private readonly auditService: IAuditService,
    private readonly events: EventEmitter2,
  ) {}

  async getGroupInfo(groupId: string, workspaceId: string): Promise<Group> {
    const group = await this.groupRepo.findById(groupId, workspaceId, {
      includeMemberCount: true,
    });

    if (!group) {
      throw new NotFoundException('Group not found');
    }

    return group;
  }

  async createGroup(
    authUser: User,
    workspaceId: string,
    createGroupDto: CreateGroupDto,
    trx?: KyselyTransaction,
  ): Promise<Group> {
    const groupExists = await this.groupRepo.findByName(
      createGroupDto.name,
      workspaceId,
    );
    if (groupExists) {
      throw new BadRequestException(
        errorBody(ErrorCode.GROUP_NAME_TAKEN, 'Group name already exists'),
      );
    }
    const insertableGroup: InsertableGroup = {
      name: createGroupDto.name,
      description: createGroupDto.description,
      isDefault: false,
      creatorId: authUser.id,
      workspaceId: workspaceId,
    };

    const createdGroup = await this.groupRepo.insertGroup(insertableGroup, trx);

    if (createGroupDto?.userIds && createGroupDto.userIds.length > 0) {
      await this.groupUserService.addUsersToGroupBatch(
        createGroupDto.userIds,
        createdGroup.id,
        workspaceId,
      );
    }

    this.auditService.log({
      event: AuditEvent.GROUP_CREATED,
      resourceType: AuditResource.GROUP,
      resourceId: createdGroup.id,
      changes: {
        after: {
          name: createdGroup.name,
          description: createdGroup.description,
        },
      },
    });

    return createdGroup;
  }

  async updateGroup(
    workspaceId: string,
    updateGroupDto: UpdateGroupDto,
  ): Promise<Group> {
    const group = await this.groupRepo.findById(
      updateGroupDto.groupId,
      workspaceId,
      { includeMemberCount: true },
    );

    if (!group) {
      throw new NotFoundException('Group not found');
    }

    if (group.isDefault) {
      throw new BadRequestException(
        errorBody(
          ErrorCode.GROUP_DEFAULT_PROTECTED,
          'You cannot update a default group',
        ),
      );
    }

    const groupBefore = { name: group.name, description: group.description };

    if (updateGroupDto.name) {
      const existingGroup = await this.groupRepo.findByName(
        updateGroupDto.name,
        workspaceId,
      );

      if (existingGroup && group.name !== existingGroup.name) {
        throw new BadRequestException(
          errorBody(ErrorCode.GROUP_NAME_TAKEN, 'Group name already exists'),
        );
      }

      group.name = updateGroupDto.name;
    }

    if (updateGroupDto.description) {
      group.description = updateGroupDto.description;
    }

    await this.groupRepo.update(
      {
        name: updateGroupDto.name,
        description: updateGroupDto.description,
      },
      group.id,
      workspaceId,
    );

    const changes = diffAuditTrackedFields(
      ['name', 'description'],
      updateGroupDto,
      groupBefore,
      group,
    );

    if (changes) {
      this.auditService.log({
        event: AuditEvent.GROUP_UPDATED,
        resourceType: AuditResource.GROUP,
        resourceId: group.id,
        changes,
      });
    }

    return group;
  }

  async getWorkspaceGroups(
    workspaceId: string,
    paginationOptions: PaginationOptions,
  ): Promise<CursorPaginationResult<Group>> {
    return this.groupRepo.getGroupsPaginated(workspaceId, paginationOptions);
  }

  async getGroupTree(workspaceId: string) {
    const groups = await this.groupRepo.findAllByWorkspace(workspaceId);

    const allGroupUsers = await this.db
      .selectFrom('groupUsers')
      .innerJoin('users', 'users.id', 'groupUsers.userId')
      .innerJoin('groups', 'groups.id', 'groupUsers.groupId')
      .select([
        'groupUsers.groupId',
        'users.id',
        'users.name',
        'users.email',
        'users.avatarUrl',
      ])
      .where('groups.workspaceId', '=', workspaceId)
      .where('users.deletedAt', 'is', null)
      .where('users.deactivatedAt', 'is', null)
      .execute();

    const membersByGroup = new Map<
      string,
      { id: string; name: string; email: string; avatarUrl: string }[]
    >();
    for (const row of allGroupUsers) {
      if (!membersByGroup.has(row.groupId)) {
        membersByGroup.set(row.groupId, []);
      }
      membersByGroup.get(row.groupId).push({
        id: row.id,
        name: row.name,
        email: row.email,
        avatarUrl: row.avatarUrl,
      });
    }

    const SEPARATOR = '｜';

    groups.sort(
      (a, b) => a.name.split(SEPARATOR).length - b.name.split(SEPARATOR).length,
    );

    const nodeMap = new Map<string, any>();
    const roots: any[] = [];

    for (const group of groups) {
      const segments = group.name.split(SEPARATOR);
      const displayName = segments[segments.length - 1];
      const parentKey =
        segments.length > 1 ? segments.slice(0, -1).join(SEPARATOR) : '';

      const node = {
        id: group.id,
        name: group.name,
        displayName,
        memberCount: membersByGroup.get(group.id)?.length ?? 0,
        isDefault: group.isDefault,
        isExternal: group.isExternal,
        children: [] as any[],
        members: [] as any[],
      };

      nodeMap.set(group.name, node);

      if (parentKey && nodeMap.has(parentKey)) {
        nodeMap.get(parentKey).children.push(node);
      } else {
        roots.push(node);
      }
    }

    const collectDescendantGroupIds = (node: any): Set<string> => {
      const ids = new Set<string>();
      for (const child of node.children) {
        ids.add(child.id);
        for (const id of collectDescendantGroupIds(child)) {
          ids.add(id);
        }
      }
      return ids;
    };

    for (const [, node] of nodeMap) {
      const directMembers = membersByGroup.get(node.id) || [];
      const descendantIds = collectDescendantGroupIds(node);

      if (descendantIds.size === 0) {
        node.members = directMembers;
      } else {
        const descendantUserIds = new Set<string>();
        for (const descId of descendantIds) {
          const descMembers = membersByGroup.get(descId) || [];
          for (const m of descMembers) {
            descendantUserIds.add(m.id);
          }
        }
        node.members = directMembers.filter(
          (m) => !descendantUserIds.has(m.id),
        );
      }
    }

    const sortChildren = (nodes: any[]) => {
      nodes.sort((a, b) => b.memberCount - a.memberCount);
      nodes.forEach((n) => sortChildren(n.children));
    };
    sortChildren(roots);

    return roots;
  }

  async deleteGroup(groupId: string, workspaceId: string): Promise<void> {
    const group = await this.findAndValidateGroup(groupId, workspaceId);
    if (group.isDefault) {
      throw new BadRequestException(
        errorBody(
          ErrorCode.GROUP_DEFAULT_PROTECTED,
          'You cannot delete a default group',
        ),
      );
    }

    const [userIds, spaceIds] = await Promise.all([
      this.groupUserRepo.getUserIdsByGroupId(groupId),
      this.spaceMemberRepo.getSpaceIdsByGroupId(groupId),
    ]);

    await executeTx(this.db, async (trx) => {
      await this.groupRepo.delete(groupId, workspaceId, { trx });

      for (const spaceId of spaceIds) {
        await this.watcherRepo.deleteByUsersWithoutSpaceAccess(
          userIds,
          spaceId,
          { trx },
        );

        await this.favoriteRepo.deleteByUsersWithoutSpaceAccess(
          userIds,
          spaceId,
          { trx },
        );
      }
    });

    await this.events.emitAsync(SPACE_ACCESS_CHANGED, { userIds: userIds });

    this.auditService.log({
      event: AuditEvent.GROUP_DELETED,
      resourceType: AuditResource.GROUP,
      resourceId: groupId,
      changes: {
        before: {
          name: group.name,
          description: group.description,
        },
      },
    });
  }

  async findAndValidateGroup(
    groupId: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<Group> {
    const group = await this.groupRepo.findById(groupId, workspaceId, {
      trx,
    });
    if (!group) {
      throw new NotFoundException('Group not found');
    }

    return group;
  }
}
