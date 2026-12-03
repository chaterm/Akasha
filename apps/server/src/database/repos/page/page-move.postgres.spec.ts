import { CamelCasePlugin, Kysely, sql } from 'kysely';
import { PostgresJSDialect } from 'kysely-postgres-js';
import * as postgres from 'postgres';
import { DbInterface } from '@akasha/db/types/db.interface';
import { normalizePostgresUrl } from '../../../common/helpers';
import { PageRepo } from './page.repo';

const databaseUrl = process.env.AKASHA_MIGRATION_TEST_DATABASE_URL?.trim();
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres('PageRepo PostgreSQL moves', () => {
  it('detaches live and trashed pages in one update and leaves their descendants attached', async () => {
    const updates: string[] = [];
    const db = new Kysely<DbInterface>({
      dialect: new PostgresJSDialect({
        postgres: postgres(normalizePostgresUrl(databaseUrl!), { max: 1 }),
      }),
      plugins: [new CamelCasePlugin()],
      log: ({ query }) => {
        if (/^\s*update\b/i.test(query.sql)) updates.push(query.sql);
      },
    });
    try {
      await sql`
        create temp table pages (
          id uuid primary key, parent_page_id uuid, space_id uuid not null,
          position varchar, updated_at timestamptz, deleted_at timestamptz,
          deleted_by_id uuid, workspace_id uuid
        )
      `.execute(db);
      await sql`
        insert into pages (id, parent_page_id, space_id, position, deleted_at)
        values
          (${id(1)}, ${id(9)}, ${id(10)}, 'a0', null),
          (${id(2)}, ${id(9)}, ${id(10)}, 'a1', null),
          (${id(3)}, ${id(2)}, ${id(10)}, 'a0', null),
          (${id(4)}, ${id(9)}, ${id(11)}, 'a0', null),
          (${id(5)}, ${id(9)}, ${id(10)}, 'a4', now())
      `.execute(db);
      const repo = new PageRepo(db, {} as never, { emit: jest.fn() } as never);
      const detachedIds = await db.transaction().execute((trx) =>
        repo.detachPagesToSpaceRoot(
          {
            spaceId: id(10),
            pageIds: [id(2), id(1), id(5)],
            positions: ['a2', 'a3', 'a4'],
          },
          trx,
        ),
      );
      expect(updates).toHaveLength(1);
      expect(detachedIds.sort()).toEqual([id(1), id(2), id(5)]);
      const rows = await db
        .selectFrom('pages')
        .select(['id', 'parentPageId', 'position', 'spaceId'])
        .orderBy('id')
        .execute();
      expect(rows).toEqual([
        { id: id(1), parentPageId: null, position: 'a3', spaceId: id(10) },
        { id: id(2), parentPageId: null, position: 'a2', spaceId: id(10) },
        { id: id(3), parentPageId: id(2), position: 'a0', spaceId: id(10) },
        { id: id(4), parentPageId: id(9), position: 'a0', spaceId: id(11) },
        { id: id(5), parentPageId: null, position: 'a4', spaceId: id(10) },
      ]);
      const trashed = await db
        .selectFrom('pages')
        .select('deletedAt')
        .where('id', '=', id(5))
        .executeTakeFirstOrThrow();
      expect(trashed.deletedAt).toBeInstanceOf(Date);

      // A child already in the trash at scan time still has its old parent.
      await sql`insert into pages (id, parent_page_id, space_id, deleted_at)
        values (${id(6)}, ${id(4)}, ${id(10)}, now())`.execute(db);
      await repo.restorePage(id(6), id(20));
      await expect(
        db
          .selectFrom('pages')
          .select(['parentPageId', 'spaceId', 'deletedAt'])
          .where('id', '=', id(6))
          .executeTakeFirstOrThrow(),
      ).resolves.toEqual({
        parentPageId: null,
        spaceId: id(10),
        deletedAt: null,
      });
    } finally {
      await db.destroy();
    }
  });
});

function id(value: number): string {
  return `00000000-0000-0000-0000-${String(value).padStart(12, '0')}`;
}
