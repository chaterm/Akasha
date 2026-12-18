import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB, KyselyTransaction } from '@akasha/db/types/kysely.types';
import { dbOrTx } from '@akasha/db/utils';
import { sql } from 'kysely';
import {
  InsertableSpaceMember,
  Space,
  SpaceMember,
  UpdatableSpaceMember,
} from '@akasha/db/types/entity.types';
import { PaginationOptions } from '../../pagination/pagination-options';
import {
  MemberInfo,
  SpaceListOptions,
  UserSpaceRole,
  UserSpaceRoleWithSpaceId,
} from './types';
import {
  emptyCursorPaginationResult,
  executeWithCursorPagination,
} from '@akasha/db/pagination/cursor-pagination';
import { GroupRepo } from '@akasha/db/repos/group/group.repo';
import { SpaceRepo } from '@akasha/db/repos/space/space.repo';
import { findHighestUserSpaceRole } from '@akasha/db/repos/space/utils';
import { UserType } from '../../../common/auth/user-type';
import { ApiKeyType } from '../../../common/auth/api-key-type';
import { SpaceRole } from '../../../common/helpers/types/permission';

@Injectable()
export class SpaceMemberRepo {
  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly groupRepo: GroupRepo,
    private readonly spaceRepo: SpaceRepo,
  ) {}

  async insertSpaceMember(
    insertableSpaceMember: InsertableSpaceMember,
    trx?: KyselyTransaction,
  ): Promise<void> {
    const db = dbOrTx(this.db, trx);
    await db
      .insertInto('spaceMembers')
      .values(insertableSpaceMember)
      .returningAll()
      .execute();
  }

  async updateSpaceMember(
    updatableSpaceMember: UpdatableSpaceMember,
    spaceMemberId: string,
    spaceId: string,
  ): Promise<void> {
    await this.db
      .updateTable('spaceMembers')
      .set(updatableSpaceMember)
      .where('id', '=', spaceMemberId)
      .where('spaceId', '=', spaceId)
      .execute();
  }

  async getSpaceMemberByTypeId(
    spaceId: string,
    opts: {
      userId?: string;
      groupId?: string;
    },
    trx?: KyselyTransaction,
  ): Promise<SpaceMember> {
    const db = dbOrTx(this.db, trx);
    let query = db
      .selectFrom('spaceMembers')
      .selectAll()
      .where('spaceId', '=', spaceId);
    if (opts.userId) {
      query = query.where('userId', '=', opts.userId);
    } else if (opts.groupId) {
      query = query.where('groupId', '=', opts.groupId);
    } else {
      throw new BadRequestException('Please provide a userId or groupId');
    }
    return query.executeTakeFirst();
  }

  async removeSpaceMemberById(
    memberId: string,
    spaceId: string,
    opts?: { trx?: KyselyTransaction },
  ): Promise<void> {
    const { trx } = opts;
    const db = dbOrTx(this.db, trx);
    await db
      .deleteFrom('spaceMembers')
      .where('id', '=', memberId)
      .where('spaceId', '=', spaceId)
      .execute();
  }

  async removeUserFromNonPersonalSpaces(
    userId: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<void> {
    const db = dbOrTx(this.db, trx);
    const personalSpaceIds = db
      .selectFrom('spaces')
      .select('id')
      .where('workspaceId', '=', workspaceId)
      .where('personalOwnerId', '=', userId);

    await db
      .deleteFrom('spaceMembers')
      .where('userId', '=', userId)
      .where('spaceId', 'not in', personalSpaceIds)
      .execute();
  }

  async removeAllDirectMembershipsForUser(
    userId: string,
    trx: KyselyTransaction,
  ): Promise<void> {
    await trx.deleteFrom('spaceMembers').where('userId', '=', userId).execute();
  }

  async roleCountBySpaceId(role: string, spaceId: string): Promise<number> {
    const { count } = await this.db
      .selectFrom('spaceMembers')
      .select((eb) => eb.fn.count('role').as('count'))
      .where('role', '=', role)
      .where('spaceId', '=', spaceId)
      .executeTakeFirst();

    return count as number;
  }

  async getSpaceMembersPaginated(
    spaceId: string,
    pagination: PaginationOptions,
    privateOwnerId?: string,
  ) {
    let baseQuery = this.db
      .selectFrom('spaceMembers')
      .leftJoin('users', 'users.id', 'spaceMembers.userId')
      .leftJoin('groups', 'groups.id', 'spaceMembers.groupId')
      .select([
        'spaceMembers.id as id',
        'users.id as userId',
        'users.name as userName',
        'users.avatarUrl as userAvatarUrl',
        'users.email as userEmail',
        'users.userType',
        'groups.id as groupId',
        'groups.name as groupName',
        'groups.isDefault as groupIsDefault',
        'spaceMembers.role',
        'spaceMembers.createdAt',
      ])
      .select((eb) => this.groupRepo.withMemberCount(eb))
      .select(
        sql<number>`case when groups.id is not null then 1 else 0 end`.as(
          'isGroup',
        ),
      )
      .select(
        sql<number>`case "space_members"."role" when 'admin' then 1 when 'writer' then 2 when 'reader' then 3 else 4 end`.as(
          'roleOrder',
        ),
      )
      .select(sql<string>`coalesce(users.name, groups.name)`.as('memberName'))
      .where('spaceMembers.spaceId', '=', spaceId);

    if (privateOwnerId) {
      baseQuery = baseQuery.where((eb) =>
        eb.or([
          eb('users.id', '=', privateOwnerId),
          eb.and([
            eb('users.userType', '=', UserType.AGENT),
            eb('users.deletedAt', 'is', null),
            eb('users.deactivatedAt', 'is', null),
            eb.exists(
              eb.selectFrom('apiKeys')
                .innerJoin('apiKeySpaces', 'apiKeySpaces.apiKeyId', 'apiKeys.id')
                .select('apiKeys.id')
                .whereRef('apiKeys.agentUserId', '=', 'users.id')
                .whereRef('apiKeys.workspaceId', '=', 'users.workspaceId')
                .whereRef('apiKeySpaces.spaceId', '=', 'spaceMembers.spaceId')
                .where('apiKeys.keyType', '=', ApiKeyType.AGENT)
                .where('apiKeys.deletedAt', 'is', null),
            ),
          ]),
        ]),
      );
    } else {
      baseQuery = baseQuery.where((eb) =>
        eb.or([
          eb('users.id', 'is', null),
          eb('users.userType', '=', UserType.NORMAL),
        ]),
      );
    }

    if (pagination.query) {
      baseQuery = baseQuery.where((eb) =>
        eb(
          sql`f_unaccent(users.name)`,
          'ilike',
          sql`f_unaccent(${'%' + pagination.query + '%'})`,
        )
          .or(
            sql`users.email`,
            'ilike',
            sql`f_unaccent(${'%' + pagination.query + '%'})`,
          )
          .or(
            sql`f_unaccent(groups.name)`,
            'ilike',
            sql`f_unaccent(${'%' + pagination.query + '%'})`,
          ),
      );
    }

    const query = this.db.selectFrom(baseQuery.as('sub')).selectAll('sub');

    const result = await executeWithCursorPagination(query, {
      perPage: pagination.limit,
      cursor: pagination.cursor,
      beforeCursor: pagination.beforeCursor,
      fields: [
        { expression: 'sub.roleOrder', direction: 'asc', key: 'roleOrder' },
        { expression: 'sub.isGroup', direction: 'desc', key: 'isGroup' },
        { expression: 'sub.memberName', direction: 'asc', key: 'memberName' },
        { expression: 'sub.id', direction: 'asc', key: 'id' },
      ],
      parseCursor: (cursor) => ({
        roleOrder: parseInt(cursor.roleOrder, 10),
        isGroup: parseInt(cursor.isGroup, 10),
        memberName: cursor.memberName,
        id: cursor.id,
      }),
    });

    let memberInfo: MemberInfo;

    const members = result.items.map((member) => {
      if (member.userId) {
        memberInfo = {
          id: member.userId,
          name: member.userName,
          ...(member.userType === UserType.AGENT
            ? { isAgent: true }
            : { email: member.userEmail }),
          avatarUrl: member.userAvatarUrl,
          type: 'user',
        };
      } else if (member.groupId) {
        memberInfo = {
          id: member.groupId,
          name: member.groupName,
          memberCount: member.memberCount as number,
          isDefault: member.groupIsDefault,
          type: 'group',
        };
      }

      return {
        ...memberInfo,
        role: member.role,
        createdAt: member.createdAt,
      };
    });

    result.items = members as any;

    return result;
  }

  async getUserSpaceRoles(
    userId: string,
    spaceId: string,
  ): Promise<UserSpaceRole[]> {
    const roles = await this.findUserSpaceRolesForSpaces({
      userId,
      spaceIds: [spaceId],
    });
    return roles.length > 0
      ? roles.map(({ userId, role }) => ({ userId, role }))
      : undefined;
  }

  async findUserSpaceRolesForSpaces(input: {
    userId: string;
    spaceIds: string[];
  }): Promise<UserSpaceRoleWithSpaceId[]> {
    if (input.spaceIds.length === 0) return [];

    return this.db
      .selectFrom('spaceMembers')
      .select(['userId', 'spaceId', 'role'])
      .where('userId', '=', input.userId)
      .where('spaceId', 'in', input.spaceIds)
      .unionAll(
        this.db
          .selectFrom('spaceMembers')
          .innerJoin('groupUsers', 'groupUsers.groupId', 'spaceMembers.groupId')
          .select(['groupUsers.userId', 'spaceMembers.spaceId', 'role'])
          .where('groupUsers.userId', '=', input.userId)
          .where('spaceMembers.spaceId', 'in', input.spaceIds),
      )
      .execute();
  }

  async getUserIdsWithSpaceAccess(
    userIds: string[],
    spaceId: string,
  ): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();

    const rows = await this.db
      .selectFrom('spaceMembers')
      .select('userId')
      .where('userId', 'in', userIds)
      .where('spaceId', '=', spaceId)
      .unionAll(
        this.db
          .selectFrom('spaceMembers')
          .innerJoin('groupUsers', 'groupUsers.groupId', 'spaceMembers.groupId')
          .select('groupUsers.userId')
          .where('groupUsers.userId', 'in', userIds)
          .where('spaceMembers.spaceId', '=', spaceId),
      )
      .execute();

    return new Set(rows.map((r) => r.userId));
  }

  async getSpaceIdsByGroupId(groupId: string): Promise<string[]> {
    const rows = await this.db
      .selectFrom('spaceMembers')
      .select('spaceId')
      .where('groupId', '=', groupId)
      .execute();

    return rows.map((r) => r.spaceId);
  }

  getUserSpaceIdsQuery(userId: string, { fullReadOnly = false } = {}) {
    const direct = this.db
      .selectFrom('spaceMembers')
      .innerJoin('spaces', 'spaces.id', 'spaceMembers.spaceId')
      .select('spaces.id')
      .where('spaceMembers.userId', '=', userId);
    const viaGroup = this.db
      .selectFrom('spaceMembers')
      .innerJoin('groupUsers', 'groupUsers.groupId', 'spaceMembers.groupId')
      .innerJoin('spaces', 'spaces.id', 'spaceMembers.spaceId')
      .select('spaces.id')
      .where('groupUsers.userId', '=', userId);
    if (!fullReadOnly) return direct.union(viaGroup);
    const roles = [SpaceRole.READER, SpaceRole.WRITER, SpaceRole.ADMIN];
    return direct
      .where('spaceMembers.role', 'in', roles)
      .union(viaGroup.where('spaceMembers.role', 'in', roles));
  }

  async hasCollaboratorMembership(userId: string): Promise<boolean> {
    return Boolean(
      await this.db
        .selectFrom('spaceMembers')
        .select('id')
        .where('role', '=', SpaceRole.COLLABORATOR)
        .where((eb) =>
          eb.or([
            eb('userId', '=', userId),
            eb(
              'groupId',
              'in',
              eb
                .selectFrom('groupUsers')
                .select('groupId')
                .where('userId', '=', userId),
            ),
          ]),
        )
        .executeTakeFirst(),
    );
  }

  async getUserSpaceIds(
    userId: string,
    options?: { fullReadOnly?: boolean },
  ): Promise<string[]> {
    const membership = await this.getUserSpaceIdsQuery(
      userId,
      options,
    ).execute();
    return membership.map((space) => space.id);
  }

  async getUserRolesForSpaces(
    userId: string,
    spaceIds: string[],
  ): Promise<{ spaceId: string; role: string }[]> {
    if (spaceIds.length === 0) return [];

    return this.db
      .selectFrom('spaceMembers')
      .select(['spaceId', 'role'])
      .where('userId', '=', userId)
      .where('spaceId', 'in', spaceIds)
      .unionAll(
        this.db
          .selectFrom('spaceMembers')
          .innerJoin('groupUsers', 'groupUsers.groupId', 'spaceMembers.groupId')
          .select(['spaceMembers.spaceId', 'spaceMembers.role'])
          .where('groupUsers.userId', '=', userId)
          .where('spaceMembers.spaceId', 'in', spaceIds),
      )
      .execute();
  }

  async getUserSpaceIdsByHighestRole(
    userId: string,
    roles: string[],
  ): Promise<string[]> {
    const rows = await this.db
      .selectFrom('spaceMembers')
      .select(['spaceId', 'role'])
      .where('userId', '=', userId)
      .unionAll(
        this.db
          .selectFrom('spaceMembers')
          .innerJoin('groupUsers', 'groupUsers.groupId', 'spaceMembers.groupId')
          .select(['spaceMembers.spaceId', 'spaceMembers.role'])
          .where('groupUsers.userId', '=', userId),
      )
      .execute();

    const rolesBySpace = new Map<string, UserSpaceRole[]>();
    for (const row of rows) {
      const existing = rolesBySpace.get(row.spaceId) || [];
      existing.push({ userId, role: row.role });
      rolesBySpace.set(row.spaceId, existing);
    }

    const spaceIds: string[] = [];
    for (const [spaceId, spaceRoles] of rolesBySpace) {
      if (roles.includes(findHighestUserSpaceRole(spaceRoles))) {
        spaceIds.push(spaceId);
      }
    }
    return spaceIds;
  }

  async getUserSpaces(
    userId: string,
    pagination: SpaceListOptions,
    allowedSpaceIds?: string[],
  ) {
    if (allowedSpaceIds?.length === 0) {
      return emptyCursorPaginationResult<Space>(pagination.limit, 0);
    }
    let query = this.db
      .selectFrom('spaces')
      .selectAll()
      .select((eb) => [this.spaceRepo.withMemberCount(eb)])
      .where('id', 'in', this.getUserSpaceIdsQuery(userId));

    if (allowedSpaceIds) {
      query = query.where('id', 'in', allowedSpaceIds);
    }
    if (pagination.type === 'created-personal') {
      query = query
        .where('personalOwnerId', '=', pagination.ownerId)
        .where((eb) =>
          eb.or([
            eb('isDefaultPersonal', '=', true),
            eb('creatorId', '=', pagination.ownerId),
          ]),
        )
        .where('deletedAt', 'is', null);
    } else if (pagination.type === 'favorites') {
      query = query
        .where('deletedAt', 'is', null)
        .where((eb) => this.spaceRepo.isFavoritedBy(eb, userId));
    } else if (pagination.type) {
      query = query.where(
        'personalOwnerId',
        pagination.type === 'personal' ? 'is not' : 'is',
        null,
      );
    }

    if (pagination.type === 'personal' && pagination.personalKind) {
      query = query
        .where('isDefaultPersonal', '=', pagination.personalKind === 'default')
        .where('deletedAt', 'is', null);
    }

    if (pagination.role || pagination.canEditPages) {
      const roles = pagination.canEditPages
        ? [SpaceRole.ADMIN, SpaceRole.WRITER].filter(
            (role) => !pagination.role || role === pagination.role,
          )
        : [pagination.role];
      const roleSpaceIds = await this.getUserSpaceIdsByHighestRole(
        userId,
        roles,
      );
      if (roleSpaceIds.length === 0) {
        return emptyCursorPaginationResult<Space>(pagination.limit, 0);
      }
      query = query.where('id', 'in', roleSpaceIds);
    }

    if (pagination.query) {
      query = query.where((eb) =>
        eb(
          sql`f_unaccent(name)`,
          'ilike',
          sql`f_unaccent(${'%' + pagination.query + '%'})`,
        ).or(
          sql`f_unaccent(description)`,
          'ilike',
          sql`f_unaccent(${'%' + pagination.query + '%'})`,
        ),
      );
    }

    return this.spaceRepo.paginateSpaces(query, pagination);
  }
}
