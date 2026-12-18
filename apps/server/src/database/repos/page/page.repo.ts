import { Injectable } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB, KyselyTransaction } from '../../types/kysely.types';
import { dbOrTx, executeTx } from '../../utils';
import {
  InsertablePage,
  Page,
  UpdatablePage,
} from '@akasha/db/types/entity.types';
import { PaginationOptions } from '@akasha/db/pagination/pagination-options';
import {
  emptyCursorPaginationResult,
  executeWithCursorPagination,
} from '@akasha/db/pagination/cursor-pagination';
import { validate as isValidUUID } from 'uuid';
import {
  AliasedRawBuilder,
  ExpressionBuilder,
  RawBuilder,
  sql,
  SqlBool,
  UpdateResult,
} from 'kysely';
import { DB } from '@akasha/db/types/db';
import { jsonArrayFrom, jsonObjectFrom } from 'kysely/helpers/postgres';
import { SpaceMemberRepo } from '@akasha/db/repos/space/space-member.repo';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { EventName } from '../../../common/events/event.contants';

type ScopedPageListQuery = {
  filter: RawBuilder<SqlBool>;
  parentPageId: AliasedRawBuilder<string | null, 'parentPageId'>;
};

@Injectable()
export class PageRepo {
  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private spaceMemberRepo: SpaceMemberRepo,
    private eventEmitter: EventEmitter2,
  ) {}

  private baseFields: Array<keyof Page> = [
    'id',
    'slugId',
    'title',
    'icon',
    'coverPhoto',
    'position',
    'parentPageId',
    'creatorId',
    'lastUpdatedById',
    'sourceCreatorName',
    'sourceLastUpdatedByName',
    'spaceId',
    'workspaceId',
    'isLocked',
    'createdAt',
    'updatedAt',
    'deletedAt',
    'contributorIds',
  ];

  async findById(
    pageId: string,
    opts?: {
      workspaceId?: string;
      includeContent?: boolean;
      includeTextContent?: boolean;
      includeYdoc?: boolean;
      includeSpace?: boolean;
      includeCreator?: boolean;
      includeLastUpdatedBy?: boolean;
      includeContributors?: boolean;
      includeDeletedBy?: boolean;
      includeHasChildren?: boolean;
      withLock?: boolean;
      trx?: KyselyTransaction;
    },
  ): Promise<Page> {
    const db = dbOrTx(this.db, opts?.trx);

    let query = db
      .selectFrom('pages')
      .select(this.baseFields)
      .$if(opts?.includeContent, (qb) => qb.select('content'))
      .$if(opts?.includeYdoc, (qb) => qb.select('ydoc'))
      .$if(opts?.includeTextContent, (qb) => qb.select('textContent'))
      .$if(opts?.includeHasChildren, (qb) =>
        qb.select((eb) => this.withHasChildren(eb)),
      );

    if (opts?.includeCreator) {
      query = query.select((eb) => this.withCreator(eb));
    }

    if (opts?.includeLastUpdatedBy) {
      query = query.select((eb) => this.withLastUpdatedBy(eb));
    }

    if (opts?.includeContributors) {
      query = query.select((eb) => this.withContributors(eb));
    }

    if (opts?.includeDeletedBy) {
      query = query.select((eb) => this.withDeletedBy(eb));
    }

    if (opts?.includeSpace) {
      query = query.select((eb) => this.withSpace(eb));
    }

    if (opts?.withLock && opts?.trx) {
      query = query.forUpdate();
    }

    if (isValidUUID(pageId)) {
      query = query.where('id', '=', pageId);
    } else {
      query = query.where('slugId', '=', pageId);
    }

    if (opts?.workspaceId) {
      query = query.where('workspaceId', '=', opts.workspaceId);
    }

    return query.executeTakeFirst();
  }

  async findManyByIds(
    pageIds: string[],
    opts?: {
      trx?: KyselyTransaction;
      workspaceId?: string;
      includeTextContent?: boolean;
    },
  ): Promise<Page[]> {
    if (pageIds.length === 0) return [];
    const db = dbOrTx(this.db, opts?.trx);

    let query = db
      .selectFrom('pages')
      .select(this.baseFields)
      .$if(opts?.includeTextContent, (qb) => qb.select('textContent'))
      .where('id', 'in', pageIds);

    if (opts?.workspaceId) {
      query = query
        .where('workspaceId', '=', opts.workspaceId)
        .where('deletedAt', 'is', null);
    }

    return query.execute();
  }

  async findExistingPageRefs(input: {
    workspaceId: string;
    pageIds: string[];
    trx?: KyselyTransaction;
  }): Promise<
    Array<{
      id: string;
      workspaceId: string;
      spaceId: string;
      deletedAt: Date | null;
    }>
  > {
    if (input.pageIds.length === 0) return [];

    return dbOrTx(this.db, input.trx)
      .selectFrom('pages')
      .select(['id', 'workspaceId', 'spaceId', 'deletedAt'])
      .where('workspaceId', '=', input.workspaceId)
      .where('id', 'in', input.pageIds)
      .execute();
  }

  async findSpaceIdsForPages(input: {
    workspaceId: string;
    pageIds: string[];
  }): Promise<string[]> {
    if (input.pageIds.length === 0) return [];

    const rows = await this.db
      .selectFrom('pages')
      .select('spaceId')
      .distinct()
      .where('workspaceId', '=', input.workspaceId)
      .where('id', 'in', input.pageIds)
      .where('deletedAt', 'is', null)
      .execute();

    return rows.map((row) => row.spaceId);
  }

  async searchPagesInSpace(input: {
    workspaceId: string;
    spaceId: string;
    query: string;
    limit: number;
    pageFilter?: RawBuilder<SqlBool>;
  }) {
    const escapedQuery = input.query.replace(/[\\%_]/g, '\\$&');
    const pattern = `%${escapedQuery}%`;

    return this.db
      .selectFrom('pages')
      .select(['id', 'title', 'textContent', 'updatedAt'])
      .where('workspaceId', '=', input.workspaceId)
      .where('spaceId', '=', input.spaceId)
      .where('deletedAt', 'is', null)
      .where((eb) =>
        eb.or([
          eb('title', 'ilike', pattern),
          eb('textContent', 'ilike', pattern),
        ]),
      )
      .$if(Boolean(input.pageFilter), (qb) => qb.where(input.pageFilter!))
      .limit(input.limit)
      .execute();
  }

  async getPageAndDescendantIds(input: {
    rootPageId: string;
    workspaceId: string;
  }): Promise<string[]> {
    const pages = await this.db
      .withRecursive('page_descendants', (db) =>
        db
          .selectFrom('pages')
          .select(['id'])
          .where('id', '=', input.rootPageId)
          .where('workspaceId', '=', input.workspaceId)
          .unionAll((exp) =>
            exp
              .selectFrom('pages as p')
              .select(['p.id'])
              .innerJoin('page_descendants as pd', 'pd.id', 'p.parentPageId')
              .where('p.workspaceId', '=', input.workspaceId),
          ),
      )
      .selectFrom('page_descendants')
      .selectAll()
      .execute();

    return pages.map((page) => page.id);
  }

  async findPagesForKnowledgeExport(
    input: {
      workspaceId: string;
      spaceId: string;
      limit: number;
      afterId?: string;
    },
    trx?: KyselyTransaction,
  ): Promise<
    Array<{
      id: string;
      workspaceId: string;
      spaceId: string;
      title: string;
      textContent: string | null;
      content: unknown;
      updatedAt: Date;
    }>
  > {
    const db = dbOrTx(this.db, trx);
    return db
      .selectFrom('pages')
      .select([
        'id',
        'workspaceId',
        'spaceId',
        'title',
        'textContent',
        'content',
        'updatedAt',
      ])
      .where('workspaceId', '=', input.workspaceId)
      .where('spaceId', '=', input.spaceId)
      .where('deletedAt', 'is', null)
      .$if(Boolean(input.afterId), (query) =>
        query.where('id', '>', input.afterId!),
      )
      .orderBy('id', 'asc')
      .limit(input.limit)
      .execute();
  }

  async findPagesByIdsForKnowledgeExport(
    input: {
      workspaceId: string;
      spaceId: string;
      pageIds: string[];
    },
    trx?: KyselyTransaction,
  ): Promise<
    Array<{
      id: string;
      workspaceId: string;
      spaceId: string;
      title: string;
      textContent: string | null;
      content: unknown;
      updatedAt: Date;
    }>
  > {
    if (input.pageIds.length === 0) return [];

    const db = dbOrTx(this.db, trx);
    return db
      .selectFrom('pages')
      .select([
        'id',
        'workspaceId',
        'spaceId',
        'title',
        'textContent',
        'content',
        'updatedAt',
      ])
      .where('workspaceId', '=', input.workspaceId)
      .where('spaceId', '=', input.spaceId)
      .where('id', 'in', input.pageIds)
      .where('deletedAt', 'is', null)
      .execute();
  }

  async updatePage(
    updatablePage: UpdatablePage,
    pageId: string,
    trx?: KyselyTransaction,
    options?: {
      skipKnowledgeCompile?: boolean;
      skipUpdatedAt?: boolean;
      skipEvent?: boolean;
    },
  ) {
    return this.updatePages(updatablePage, [pageId], trx, options);
  }

  async updatePages(
    updatePageData: UpdatablePage,
    pageIds: string[],
    trx?: KyselyTransaction,
    options?: {
      skipKnowledgeCompile?: boolean;
      skipUpdatedAt?: boolean;
      skipEvent?: boolean;
    },
  ) {
    const updatedPages = await dbOrTx(this.db, trx)
      .updateTable('pages')
      .set(
        options?.skipUpdatedAt
          ? updatePageData
          : { ...updatePageData, updatedAt: new Date() },
      )
      .where(
        pageIds.some((pageId) => !isValidUUID(pageId)) ? 'slugId' : 'id',
        'in',
        pageIds,
      )
      .returning(['id', 'workspaceId'])
      .execute();

    const pageIdsByWorkspace = new Map<string, string[]>();
    for (const page of updatedPages) {
      const workspacePageIds = pageIdsByWorkspace.get(page.workspaceId) ?? [];
      workspacePageIds.push(page.id);
      pageIdsByWorkspace.set(page.workspaceId, workspacePageIds);
    }

    const skipKnowledgeCompile =
      options?.skipKnowledgeCompile ||
      ['content', 'textContent', 'ydoc'].some((field) =>
        Object.prototype.hasOwnProperty.call(updatePageData, field),
      );
    if (!options?.skipEvent) {
      for (const [workspaceId, updatedPageIds] of pageIdsByWorkspace) {
        this.eventEmitter.emit(EventName.PAGE_UPDATED, {
          pageIds: updatedPageIds,
          workspaceId,
          skipKnowledgeCompile,
        });
      }
    }

    return new UpdateResult(BigInt(updatedPages.length), undefined);
  }

  async detachPagesToSpaceRoot(
    input: { spaceId: string; pageIds: string[]; positions: string[] },
    trx: KyselyTransaction,
  ): Promise<string[]> {
    const result = await sql<{ id: string }>`
      UPDATE pages AS page
      SET parent_page_id = NULL,
          position = updates.position,
          updated_at = clock_timestamp()
      FROM unnest(${input.pageIds}::uuid[], ${input.positions}::text[])
        AS updates(id, position)
      WHERE page.id = updates.id
        AND page.space_id = ${input.spaceId}
      RETURNING page.id
    `.execute(trx);
    return result.rows.map((row) => row.id);
  }

  async movePagesToSpace(
    pageIds: string[],
    spaceId: string,
    trx: KyselyTransaction,
  ): Promise<string[]> {
    const updatedPages = await trx
      .updateTable('pages')
      .set({ spaceId, updatedAt: new Date() })
      .where(sql<boolean>`id = any(${pageIds}::uuid[])`)
      .returning('id')
      .execute();
    return updatedPages.map((page) => page.id);
  }

  async insertPage(
    insertablePage: InsertablePage,
    trx?: KyselyTransaction,
    options?: { deferCreatedEvent?: boolean },
  ): Promise<Page> {
    const db = dbOrTx(this.db, trx);
    const result = await db
      .insertInto('pages')
      .values(insertablePage)
      .returning(this.baseFields)
      .executeTakeFirst();

    if (!options?.deferCreatedEvent)
      this.eventEmitter.emit(EventName.PAGE_CREATED, {
        pageIds: [result.id],
        workspaceId: result.workspaceId,
      });

    return result;
  }

  async deletePage(pageId: string): Promise<void> {
    let query = this.db.deleteFrom('pages');

    if (isValidUUID(pageId)) {
      query = query.where('id', '=', pageId);
    } else {
      query = query.where('slugId', '=', pageId);
    }

    await query.execute();
  }

  async removePage(
    pageId: string,
    deletedById: string,
    workspaceId: string,
  ): Promise<void> {
    const currentDate = new Date();

    const descendants = await this.db
      .withRecursive('page_descendants', (db) =>
        db
          .selectFrom('pages')
          .select(['id'])
          .where('id', '=', pageId)
          .where('deletedAt', 'is', null)
          .unionAll((exp) =>
            exp
              .selectFrom('pages as p')
              .select(['p.id'])
              .innerJoin('page_descendants as pd', 'pd.id', 'p.parentPageId')
              .where('p.deletedAt', 'is', null),
          ),
      )
      .selectFrom('page_descendants')
      .selectAll()
      .execute();

    const pageIds = descendants.map((d) => d.id);

    if (pageIds.length > 0) {
      await executeTx(this.db, async (trx) => {
        await trx
          .updateTable('pages')
          .set({
            deletedById: deletedById,
            deletedAt: currentDate,
          })
          .where('id', 'in', pageIds)
          .where('deletedAt', 'is', null)
          .execute();

        await trx.deleteFrom('shares').where('pageId', 'in', pageIds).execute();
      });

      this.eventEmitter.emit(EventName.PAGE_SOFT_DELETED, {
        pageIds: pageIds,
        workspaceId,
      });
    }
  }

  async restorePage(pageId: string, workspaceId: string): Promise<void> {
    const pageToRestore = await this.db
      .selectFrom('pages')
      .select(['id', 'parentPageId', 'spaceId'])
      .where('id', '=', pageId)
      .executeTakeFirst();

    if (!pageToRestore) {
      return;
    }

    let shouldDetachFromParent = false;
    if (pageToRestore.parentPageId) {
      const parent = await this.db
        .selectFrom('pages')
        .select(['spaceId', 'deletedAt'])
        .where('id', '=', pageToRestore.parentPageId)
        .executeTakeFirst();

      shouldDetachFromParent =
        !parent ||
        parent.deletedAt !== null ||
        parent.spaceId !== pageToRestore.spaceId;
    }

    const pages = await this.db
      .withRecursive('page_descendants', (db) =>
        db
          .selectFrom('pages')
          .select(['id'])
          .where('id', '=', pageId)
          .unionAll((exp) =>
            exp
              .selectFrom('pages as p')
              .select(['p.id'])
              .innerJoin('page_descendants as pd', 'pd.id', 'p.parentPageId'),
          ),
      )
      .selectFrom('page_descendants')
      .selectAll()
      .execute();

    const pageIds = pages.map((p) => p.id);

    await this.db
      .updateTable('pages')
      .set({ deletedById: null, deletedAt: null })
      .where('id', 'in', pageIds)
      .execute();

    if (shouldDetachFromParent) {
      await this.db
        .updateTable('pages')
        .set({ parentPageId: null })
        .where('id', '=', pageId)
        .execute();
    }
    this.eventEmitter.emit(EventName.PAGE_RESTORED, {
      pageIds: pageIds,
      workspaceId: workspaceId,
    });
  }

  async getRecentPagesInSpace(
    spaceId: string,
    pagination: PaginationOptions,
    scope?: ScopedPageListQuery,
  ) {
    const query = this.db
      .selectFrom('pages')
      .select(
        scope
          ? this.baseFields.filter((field) => field !== 'parentPageId')
          : this.baseFields,
      )
      .$if(Boolean(scope), (qb) =>
        qb.select(scope!.parentPageId).where(scope!.filter),
      )
      .select((eb) => this.withSpace(eb))
      .where('spaceId', '=', spaceId)
      .where('deletedAt', 'is', null);

    return executeWithCursorPagination(query, {
      perPage: pagination.limit,
      cursor: pagination.cursor,
      beforeCursor: pagination.beforeCursor,
      fields: [
        { expression: 'updatedAt', direction: 'desc' },
        { expression: 'id', direction: 'desc' },
      ],
      parseCursor: (cursor) => ({
        updatedAt: new Date(cursor.updatedAt),
        id: cursor.id,
      }),
    });
  }

  async getRecentPages(
    userId: string,
    pagination: PaginationOptions,
    allowedSpaceIds?: string[],
    scope?: ScopedPageListQuery,
  ) {
    if (allowedSpaceIds?.length === 0) {
      return emptyCursorPaginationResult<Page>(pagination.limit);
    }
    let query = this.db
      .selectFrom('pages')
      .select(
        scope
          ? this.baseFields.filter((field) => field !== 'parentPageId')
          : this.baseFields,
      )
      .$if(Boolean(scope), (qb) =>
        qb.select(scope!.parentPageId).where(scope!.filter),
      )
      .select((eb) => this.withSpace(eb))
      .where('spaceId', 'in', this.spaceMemberRepo.getUserSpaceIdsQuery(userId))
      .where('deletedAt', 'is', null);

    if (allowedSpaceIds) {
      query = query.where('spaceId', 'in', allowedSpaceIds);
    }

    return executeWithCursorPagination(query, {
      perPage: pagination.limit,
      cursor: pagination.cursor,
      beforeCursor: pagination.beforeCursor,
      fields: [
        { expression: 'updatedAt', direction: 'desc' },
        { expression: 'id', direction: 'desc' },
      ],
      parseCursor: (cursor) => ({
        updatedAt: new Date(cursor.updatedAt),
        id: cursor.id,
      }),
    });
  }

  async getCreatedByPages(
    creatorId: string,
    requestingUserId: string,
    pagination: PaginationOptions,
    spaceId?: string,
    scope?: ScopedPageListQuery,
  ) {
    let query = this.db
      .selectFrom('pages')
      .select(
        scope
          ? this.baseFields.filter((field) => field !== 'parentPageId')
          : this.baseFields,
      )
      .$if(Boolean(scope), (qb) =>
        qb.select(scope!.parentPageId).where(scope!.filter),
      )
      .select((eb) => this.withSpace(eb))
      .where('creatorId', '=', creatorId)
      .where('deletedAt', 'is', null);

    if (spaceId) {
      query = query.where('spaceId', '=', spaceId);
    } else {
      query = query.where(
        'spaceId',
        'in',
        this.spaceMemberRepo.getUserSpaceIdsQuery(requestingUserId),
      );
    }

    return executeWithCursorPagination(query, {
      perPage: pagination.limit,
      cursor: pagination.cursor,
      beforeCursor: pagination.beforeCursor,
      fields: [
        { expression: 'updatedAt', direction: 'desc' },
        { expression: 'id', direction: 'desc' },
      ],
      parseCursor: (cursor) => ({
        updatedAt: new Date(cursor.updatedAt),
        id: cursor.id,
      }),
    });
  }

  async getDeletedPagesInSpace(
    spaceId: string,
    workspaceId: string,
    pagination: PaginationOptions,
  ) {
    const query = this.db
      .selectFrom('pages')
      .select(this.baseFields)
      .select('content')
      .select((eb) => this.withSpace(eb))
      .select((eb) => this.withDeletedBy(eb))
      .where('spaceId', '=', spaceId)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is not', null)
      // Only include pages that are either root pages (no parent) or whose parent is not deleted
      // This prevents showing orphaned pages when their parent has been soft-deleted
      .where((eb) =>
        eb.or([
          eb('parentPageId', 'is', null),
          eb.not(
            eb.exists(
              eb
                .selectFrom('pages as parent')
                .select('parent.id')
                .where('parent.id', '=', eb.ref('pages.parentPageId'))
                .where('parent.deletedAt', 'is not', null),
            ),
          ),
        ]),
      );

    return executeWithCursorPagination(query, {
      perPage: pagination.limit,
      cursor: pagination.cursor,
      beforeCursor: pagination.beforeCursor,
      fields: [
        { expression: 'deletedAt', direction: 'desc' },
        { expression: 'id', direction: 'desc' },
      ],
      parseCursor: (cursor) => ({
        deletedAt: new Date(cursor.deletedAt),
        id: cursor.id,
      }),
    });
  }

  withSpace(eb: ExpressionBuilder<DB, 'pages'>) {
    return jsonObjectFrom(
      eb
        .selectFrom('spaces')
        .select(['spaces.id', 'spaces.name', 'spaces.slug'])
        .whereRef('spaces.id', '=', 'pages.spaceId'),
    ).as('space');
  }

  withCreator(eb: ExpressionBuilder<DB, 'pages'>) {
    return jsonObjectFrom(
      eb
        .selectFrom('users')
        .select(['users.id', 'users.name', 'users.avatarUrl'])
        .whereRef('users.id', '=', 'pages.creatorId'),
    ).as('creator');
  }

  withLastUpdatedBy(eb: ExpressionBuilder<DB, 'pages'>) {
    return jsonObjectFrom(
      eb
        .selectFrom('users')
        .select(['users.id', 'users.name', 'users.avatarUrl'])
        .whereRef('users.id', '=', 'pages.lastUpdatedById'),
    ).as('lastUpdatedBy');
  }

  withDeletedBy(eb: ExpressionBuilder<DB, 'pages'>) {
    return jsonObjectFrom(
      eb
        .selectFrom('users')
        .select(['users.id', 'users.name', 'users.avatarUrl'])
        .whereRef('users.id', '=', 'pages.deletedById'),
    ).as('deletedBy');
  }

  withContributors(eb: ExpressionBuilder<DB, 'pages'>) {
    return jsonArrayFrom(
      eb
        .selectFrom('users')
        .select(['users.id', 'users.name', 'users.avatarUrl'])
        .whereRef('users.id', '=', sql`ANY(${eb.ref('pages.contributorIds')})`),
    ).as('contributors');
  }

  withHasChildren(eb: ExpressionBuilder<DB, 'pages'>) {
    return eb
      .selectFrom('pages as child')
      .select((eb) =>
        eb
          .case()
          .when(eb.fn.countAll(), '>', 0)
          .then(true)
          .else(false)
          .end()
          .as('count'),
      )
      .whereRef('child.parentPageId', '=', 'pages.id')
      .where('child.deletedAt', 'is', null)
      .limit(1)
      .as('hasChildren');
  }

  async isSelfOrAncestor(pageId: string, ancestorId: string) {
    const row = await this.db
      .withRecursive('page_ancestors', (db) =>
        db
          .selectFrom('pages')
          .select(['id', 'parentPageId'])
          .where('id', '=', pageId)
          .union((exp) =>
            exp
              .selectFrom('pages as p')
              .select(['p.id', 'p.parentPageId'])
              .innerJoin('page_ancestors as pa', 'pa.parentPageId', 'p.id'),
          ),
      )
      .selectFrom('page_ancestors')
      .select('id')
      .where('id', '=', ancestorId)
      .limit(1)
      .executeTakeFirst();
    return !!row;
  }

  async getPageAndDescendants(
    parentPageId: string,
    opts: { includeContent: boolean },
  ) {
    return this.db
      .withRecursive('page_hierarchy', (db) =>
        db
          .selectFrom('pages')
          .select([
            'id',
            'slugId',
            'title',
            'icon',
            'position',
            'parentPageId',
            'spaceId',
            'workspaceId',
            'createdAt',
            'updatedAt',
          ])
          .$if(opts?.includeContent, (qb) => qb.select('content'))
          .where('id', '=', parentPageId)
          .where('deletedAt', 'is', null)
          .unionAll((exp) =>
            exp
              .selectFrom('pages as p')
              .select([
                'p.id',
                'p.slugId',
                'p.title',
                'p.icon',
                'p.position',
                'p.parentPageId',
                'p.spaceId',
                'p.workspaceId',
                'p.createdAt',
                'p.updatedAt',
              ])
              .$if(opts?.includeContent, (qb) => qb.select('p.content'))
              .innerJoin('page_hierarchy as ph', 'p.parentPageId', 'ph.id')
              .where('p.deletedAt', 'is', null),
          ),
      )
      .selectFrom('page_hierarchy')
      .selectAll()
      .execute();
  }

  async getPageAndDescendantsExcludingRestricted(
    parentPageId: string,
    opts: { includeContent: boolean },
  ) {
    return (
      this.db
        .withRecursive('page_hierarchy', (db) =>
          db
            .selectFrom('pages')
            .leftJoin('pageAccess', 'pageAccess.pageId', 'pages.id')
            .select([
              'pages.id',
              'pages.slugId',
              'pages.title',
              'pages.icon',
              'pages.position',
              'pages.parentPageId',
              'pages.spaceId',
              'pages.workspaceId',
              'pages.updatedAt',
              sql<boolean>`page_access.id IS NOT NULL`.as('isRestricted'),
            ])
            .$if(opts?.includeContent, (qb) => qb.select('pages.content'))
            .where('pages.id', '=', parentPageId)
            .where('pages.deletedAt', 'is', null)
            .unionAll((exp) =>
              exp
                .selectFrom('pages as p')
                .innerJoin('page_hierarchy as ph', 'p.parentPageId', 'ph.id')
                .leftJoin('pageAccess', 'pageAccess.pageId', 'p.id')
                .select([
                  'p.id',
                  'p.slugId',
                  'p.title',
                  'p.icon',
                  'p.position',
                  'p.parentPageId',
                  'p.spaceId',
                  'p.workspaceId',
                  'p.updatedAt',
                  sql<boolean>`page_access.id IS NOT NULL`.as('isRestricted'),
                ])
                .$if(opts?.includeContent, (qb) => qb.select('p.content'))
                .where('p.deletedAt', 'is', null)
                // Only recurse into children of non-restricted pages
                .where('ph.isRestricted', '=', false),
            ),
        )
        .selectFrom('page_hierarchy')
        .select([
          'id',
          'slugId',
          'title',
          'icon',
          'position',
          'parentPageId',
          'spaceId',
          'workspaceId',
          'updatedAt',
        ])
        .$if(opts?.includeContent, (qb) => qb.select('content'))
        // Filter out restricted pages from the result
        .where('isRestricted', '=', false)
        .execute()
    );
  }
}
