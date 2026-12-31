import { CamelCasePlugin, Kysely, sql } from 'kysely';
import { PostgresJSDialect } from 'kysely-postgres-js';
import * as postgres from 'postgres';
import { SearchService } from './search.service';
import {
  up,
  down,
} from '../../database/migrations/20261230T110000-recent-user-mentions';

const url = process.env.AKASHA_MIGRATION_TEST_DATABASE_URL?.trim();
const testPostgres = url ? it : it.skip;

testPostgres(
  '按提及时间去重、合并本次选择并隔离账号，输入后切换到完整搜索',
  async () => {
    const db = new Kysely<any>({
      dialect: new PostgresJSDialect({ postgres: postgres(url!, { max: 1 }) }),
      plugins: [new CamelCasePlugin()],
    });
    const service = new SearchService(db, null, null, null, null);
    const id = (i: number) =>
      `01900000-0000-7000-8000-${String(i).padStart(12, '0')}`;
    const search = async (recentMentionUserIds: string[], query = '') =>
      service.searchSuggestions(
        {
          includeUsers: true,
          excludeDeactivatedUsers: true,
          query,
          limit: 5,
          recentMentionUserIds,
        },
        id(0),
        id(20),
      );
    const schema = `mentions_${process.pid}_${Date.now()}`;
    try {
      await sql`create schema ${sql.id(schema)}`.execute(db);
      await sql`set search_path to ${sql.id(schema)}`.execute(db);
      await sql`create function f_unaccent(text) returns text language sql immutable as 'select $1'`.execute(
        db,
      );
      await sql`create table users (id uuid primary key, name text, email text, avatar_url text, workspace_id uuid, deleted_at timestamptz, deactivated_at timestamptz)`.execute(
        db,
      );
      await sql`create table notifications (actor_id uuid, user_id uuid, workspace_id uuid, type text, created_at timestamptz)`.execute(
        db,
      );
      await up(db);
      await db
        .insertInto('users')
        .values(
          Array.from({ length: 16 }, (_, i) => ({
            id: id(i),
            name: `user-${i}`,
            email: `u${i}@example.test`,
            avatarUrl: 'avatar',
            workspaceId: id(i === 13 ? 21 : 20),
            deletedAt: i === 14 ? new Date() : null,
            deactivatedAt: i === 15 ? new Date() : null,
          })),
        )
        .execute();
      expect((await search([])).hasRecentMentions).toBe(false);
      const rows = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 13, 14, 15].map(
        (i, index) => ({
          actorId: id(0),
          userId: id(i),
          workspaceId: id(20),
          type: i % 2 ? 'page.user_mention' : 'comment.user_mention',
          createdAt: new Date(index * 1000),
        }),
      );
      const last = { ...rows[0], userId: id(12), createdAt: new Date() };
      await db
        .insertInto('notifications')
        .values([
          ...rows,
          { ...last, actorId: id(3) },
          { ...last, type: 'page.updated' },
          { ...last, workspaceId: id(21) },
        ])
        .execute();
      const saved = await search([]);
      expect(saved.hasRecentMentions).toBe(true);
      expect(saved.users.map((u) => u.id)).toEqual(
        [1, 11, 10, 9, 8, 7, 6, 5, 4, 3].map(id),
      );
      expect(saved.users[0].avatarUrl).toBe('avatar');
      expect(
        (await search([13, 14, 15, 0, 5, 5, 12].map(id))).users.map(
          (u) => u.id,
        ),
      ).toEqual([5, 12, 1, 11, 10, 9, 8, 7, 6, 4].map(id));
      expect((await search([id(5)], 'u2@')).users.map((u) => u.id)).toEqual([
        id(2),
      ]);
      await down(db);
    } finally {
      await sql`drop schema if exists ${sql.id(schema)} cascade`.execute(db);
      await db.destroy();
    }
  },
);
