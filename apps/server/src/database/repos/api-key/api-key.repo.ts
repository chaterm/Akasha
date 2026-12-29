import { Injectable } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB, KyselyTransaction } from '@akasha/db/types/kysely.types';
import { dbOrTx } from '@akasha/db/utils';
import { ApiKey, InsertableApiKey } from '@akasha/db/types/entity.types';
import { PaginationOptions } from '@akasha/db/pagination/pagination-options';
import {
  CursorPaginationResult,
  executeWithCursorPagination,
} from '@akasha/db/pagination/cursor-pagination';
import { jsonObjectFrom } from 'kysely/helpers/postgres';
import { ApiKeyType } from '../../../common/auth/api-key-type';
import { UserType } from '../../../common/auth/user-type';
import { sql } from 'kysely';
import { SpaceRole } from '../../../common/helpers/types/permission';

const API_KEY_COLUMNS = [
  'id',
  'name',
  'creatorId',
  'workspaceId',
  'expiresAt',
  'lastUsedAt',
  'createdAt',
  'updatedAt',
  'deletedAt',
  'keyType',
  'agentUserId',
  'credentialVersion',
] as const satisfies readonly (keyof ApiKey)[];

const ALIASED_API_KEY_COLUMNS = API_KEY_COLUMNS.map(
  (column) => `ak.${column}` as const,
);

@Injectable()
export class ApiKeyRepo {
  constructor(@InjectKysely() private readonly db: KyselyDB) {}

  async transaction<T>(work: (trx: KyselyTransaction) => Promise<T>) {
    return this.db.transaction().execute(work);
  }

  async findById(
    id: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<ApiKey | undefined> {
    const db = dbOrTx(this.db, trx);
    return db
      .selectFrom('apiKeys')
      .select(API_KEY_COLUMNS)
      .where('id', '=', id)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .executeTakeFirst();
  }

  async findByCredentialHash(
    credentialHash: string,
    workspaceId?: string,
  ): Promise<ApiKey | undefined> {
    let query = this.db
      .selectFrom('apiKeys')
      .select(API_KEY_COLUMNS)
      .where('credentialHash', '=', credentialHash)
      .where('deletedAt', 'is', null);
    if (workspaceId) {
      query = query.where('workspaceId', '=', workspaceId);
    }
    return query.executeTakeFirst();
  }

  async findByIdForUpdate(
    id: string,
    workspaceId: string,
    trx: KyselyTransaction,
  ): Promise<ApiKey | undefined> {
    return trx
      .selectFrom('apiKeys')
      .select(API_KEY_COLUMNS)
      .where('id', '=', id)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .forUpdate()
      .executeTakeFirst();
  }

  async findActiveAgentByEmailForUpdate(
    email: string,
    workspaceId: string,
    trx: KyselyTransaction,
  ): Promise<ApiKey | undefined> {
    return trx
      .selectFrom('apiKeys as ak')
      .innerJoin('users as agent', 'agent.id', 'ak.agentUserId')
      .select(ALIASED_API_KEY_COLUMNS)
      .where('ak.workspaceId', '=', workspaceId)
      .where('ak.keyType', '=', ApiKeyType.AGENT)
      .where('ak.deletedAt', 'is', null)
      .where('agent.workspaceId', '=', workspaceId)
      .where('agent.email', '=', email)
      .where('agent.userType', '=', UserType.AGENT)
      .where('agent.deletedAt', 'is', null)
      .where('agent.deactivatedAt', 'is', null)
      .forUpdate('ak')
      .executeTakeFirst();
  }

  async findActiveAgentByName(
    workspaceId: string,
    name: string,
    trx?: KyselyTransaction,
  ): Promise<ApiKey | undefined> {
    const db = dbOrTx(this.db, trx);
    return db
      .selectFrom('apiKeys')
      .select(API_KEY_COLUMNS)
      .where('workspaceId', '=', workspaceId)
      .where('keyType', '=', ApiKeyType.AGENT)
      .where('deletedAt', 'is', null)
      .where(sql`lower(btrim(name))`, '=', name.trim().toLowerCase())
      .executeTakeFirst();
  }

  async findUserKeys(
    creatorId: string,
    workspaceId: string,
    pagination: PaginationOptions,
    trx?: KyselyTransaction,
  ): Promise<
    CursorPaginationResult<
      ApiKey & {
        creator: {
          id: string;
          name: string;
          email: string;
          avatarUrl: string;
        } | null;
      }
    >
  > {
    const db = dbOrTx(this.db, trx);
    const query = db
      .selectFrom('apiKeys as ak')
      .select(ALIASED_API_KEY_COLUMNS)
      .select((eb) =>
        jsonObjectFrom(
          eb
            .selectFrom('users')
            .select(['id', 'name', 'email', 'avatarUrl'])
            .whereRef('users.id', '=', 'ak.creatorId'),
        ).as('creator'),
      )
      .where('ak.creatorId', '=', creatorId)
      .where('ak.workspaceId', '=', workspaceId)
      .where('ak.keyType', '=', ApiKeyType.PERSONAL)
      .where('ak.deletedAt', 'is', null);

    const result = await executeWithCursorPagination(query, {
      perPage: pagination.limit,
      cursor: pagination.cursor,
      beforeCursor: pagination.beforeCursor,
      fields: [
        { expression: 'ak.createdAt', direction: 'desc', key: 'createdAt' },
        { expression: 'ak.id', direction: 'desc', key: 'id' },
      ],
      parseCursor: (cursor) => ({
        createdAt: new Date(cursor.createdAt),
        id: cursor.id,
      }),
    });

    return result;
  }

  async findWorkspaceKeys(
    workspaceId: string,
    pagination: PaginationOptions,
    trx?: KyselyTransaction,
  ): Promise<
    CursorPaginationResult<
      ApiKey & {
        creator: {
          id: string;
          name: string;
          email: string;
          avatarUrl: string;
        } | null;
      }
    >
  > {
    const db = dbOrTx(this.db, trx);
    const query = db
      .selectFrom('apiKeys as ak')
      .select(ALIASED_API_KEY_COLUMNS)
      .select((eb) =>
        jsonObjectFrom(
          eb
            .selectFrom('users')
            .select(['id', 'name', 'email', 'avatarUrl'])
            .whereRef('users.id', '=', 'ak.creatorId'),
        ).as('creator'),
      )
      .where('ak.workspaceId', '=', workspaceId)
      .where('ak.keyType', '=', ApiKeyType.PERSONAL)
      .where('ak.deletedAt', 'is', null);

    return executeWithCursorPagination(query, {
      perPage: pagination.limit,
      cursor: pagination.cursor,
      beforeCursor: pagination.beforeCursor,
      fields: [
        { expression: 'ak.createdAt', direction: 'desc', key: 'createdAt' },
        { expression: 'ak.id', direction: 'desc', key: 'id' },
      ],
      parseCursor: (cursor) => ({
        createdAt: new Date(cursor.createdAt),
        id: cursor.id,
      }),
    });
  }

  async create(
    data: InsertableApiKey,
    trx?: KyselyTransaction,
  ): Promise<ApiKey> {
    const db = dbOrTx(this.db, trx);
    return db
      .insertInto('apiKeys')
      .values(data)
      .returning(API_KEY_COLUMNS)
      .executeTakeFirstOrThrow();
  }

  async findBindableSpaceIds(
    workspaceId: string,
    spaceIds: string[],
    trx?: KyselyTransaction,
  ): Promise<string[]> {
    if (spaceIds.length === 0) return [];
    const db = dbOrTx(this.db, trx);
    const rows = await db
      .selectFrom('spaces')
      .select('id')
      .where('workspaceId', '=', workspaceId)
      .where('id', 'in', spaceIds)
      .where('deletedAt', 'is', null)
      .execute();
    return rows.map((row) => row.id);
  }

  async findBindableSpaces(workspaceId: string, includePersonal = false) {
    return this.db
      .selectFrom('spaces')
      .select(['id', 'name'])
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .$if(includePersonal, (qb) =>
        qb.select(['personalOwnerId', 'isDefaultPersonal']),
      )
      .$if(!includePersonal, (qb) => qb.where('personalOwnerId', 'is', null))
      .orderBy('name', 'asc')
      .execute();
  }

  async createWithSpaces(
    data: InsertableApiKey,
    spaceIds: string[],
  ): Promise<ApiKey> {
    return this.db.transaction().execute(async (trx) => {
      const apiKey = await this.create(data, trx);
      await trx
        .insertInto('apiKeySpaces')
        .values(spaceIds.map((spaceId) => ({ apiKeyId: apiKey.id, spaceId })))
        .execute();
      return apiKey;
    });
  }

  async findSpaceIdsByApiKeyId(
    apiKeyId: string,
    trx?: KyselyTransaction,
  ): Promise<string[]> {
    const db = dbOrTx(this.db, trx);
    const rows = await db
      .selectFrom('apiKeySpaces')
      .select('spaceId')
      .where('apiKeyId', '=', apiKeyId)
      .execute();
    return rows.map((row) => row.spaceId);
  }

  async findBoundSpaces(
    apiKeyId: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ) {
    const db = dbOrTx(this.db, trx);
    return db
      .selectFrom('apiKeySpaces as aks')
      .innerJoin('spaces as s', 's.id', 'aks.spaceId')
      .select(['s.id', 's.name'])
      .where('aks.apiKeyId', '=', apiKeyId)
      .where('s.workspaceId', '=', workspaceId)
      .where('s.deletedAt', 'is', null)
      .orderBy('s.name', 'asc')
      .execute();
  }

  async replaceAgentSpaceBindings(
    input: {
      apiKeyId: string;
      agentUserId: string;
      spaceIds: string[];
    },
    trx: KyselyTransaction,
  ): Promise<void> {
    await trx
      .deleteFrom('apiKeySpaces')
      .where('apiKeyId', '=', input.apiKeyId)
      .execute();
    await trx
      .deleteFrom('spaceMembers')
      .where('userId', '=', input.agentUserId)
      .execute();

    if (input.spaceIds.length === 0) return;

    await trx
      .insertInto('apiKeySpaces')
      .values(
        input.spaceIds.map((spaceId) => ({
          apiKeyId: input.apiKeyId,
          spaceId,
        })),
      )
      .execute();
    await trx
      .insertInto('spaceMembers')
      .values(
        input.spaceIds.map((spaceId) => ({
          userId: input.agentUserId,
          spaceId,
          role: SpaceRole.READER,
        })),
      )
      .execute();
  }

  async findPublicKeys(workspaceId: string, pagination: PaginationOptions) {
    const query = this.db
      .selectFrom('apiKeys as ak')
      .select(ALIASED_API_KEY_COLUMNS)
      .select((eb) =>
        jsonObjectFrom(
          eb
            .selectFrom('users')
            .select(['id', 'name', 'email', 'avatarUrl'])
            .whereRef('users.id', '=', 'ak.creatorId'),
        ).as('creator'),
      )
      .select((eb) =>
        jsonObjectFrom(
          eb
            .selectFrom('users')
            .select([
              'id',
              'name',
              'email',
              'avatarUrl',
              'deletedAt',
              'deactivatedAt',
              'userType',
            ])
            .whereRef('users.id', '=', 'ak.agentUserId'),
        ).as('agentUser'),
      )
      .where('ak.workspaceId', '=', workspaceId)
      .where('ak.keyType', '=', ApiKeyType.AGENT)
      .where('ak.deletedAt', 'is', null);

    const result = await executeWithCursorPagination(query, {
      perPage: pagination.limit,
      cursor: pagination.cursor,
      beforeCursor: pagination.beforeCursor,
      fields: [
        { expression: 'ak.createdAt', direction: 'desc', key: 'createdAt' },
        { expression: 'ak.id', direction: 'desc', key: 'id' },
      ],
      parseCursor: (cursor) => ({
        createdAt: new Date(cursor.createdAt),
        id: cursor.id,
      }),
    });

    if (result.items.length === 0) return result;
    const keyIds = result.items.map((item) => item.id);
    const bindings = await this.db
      .selectFrom('apiKeySpaces as aks')
      .innerJoin('spaces as s', 's.id', 'aks.spaceId')
      .select(['aks.apiKeyId', 's.id', 's.name'])
      .where('aks.apiKeyId', 'in', keyIds)
      .orderBy('s.name', 'asc')
      .execute();

    return {
      ...result,
      items: result.items.map((item) => ({
        ...item,
        spaces: bindings
          .filter((binding) => binding.apiKeyId === item.id)
          .map(({ id, name }) => ({ id, name })),
      })),
    };
  }

  async updateName(
    id: string,
    workspaceId: string,
    name: string,
    trx?: KyselyTransaction,
  ): Promise<ApiKey> {
    const db = dbOrTx(this.db, trx);
    return db
      .updateTable('apiKeys')
      .set({ name, updatedAt: new Date() })
      .where('id', '=', id)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .returning(API_KEY_COLUMNS)
      .executeTakeFirst();
  }

  async rotateAgentCredential(
    id: string,
    workspaceId: string,
    credential: { credentialHash: string; credentialVersion: number },
    trx: KyselyTransaction,
  ): Promise<ApiKey> {
    return trx
      .updateTable('apiKeys')
      .set({ ...credential, updatedAt: new Date() })
      .where('id', '=', id)
      .where('workspaceId', '=', workspaceId)
      .where('keyType', '=', ApiKeyType.AGENT)
      .where('deletedAt', 'is', null)
      .returning(API_KEY_COLUMNS)
      .executeTakeFirstOrThrow();
  }

  async softDelete(
    id: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<void> {
    const db = dbOrTx(this.db, trx);
    await db
      .updateTable('apiKeys')
      .set({ deletedAt: new Date() })
      .where('id', '=', id)
      .where('workspaceId', '=', workspaceId)
      .executeTakeFirst();
  }

  async updateLastUsed(id: string, trx?: KyselyTransaction): Promise<void> {
    const db = dbOrTx(this.db, trx);
    await db
      .updateTable('apiKeys')
      .set({ lastUsedAt: new Date() })
      .where('id', '=', id)
      .execute();
  }
}
