import { CamelCasePlugin, Kysely, sql } from 'kysely';
import { PostgresJSDialect } from 'kysely-postgres-js';
import * as postgres from 'postgres';
import { DbInterface } from '@akasha/db/types/db.interface';
import { normalizePostgresUrl } from '../../../common/helpers';
import { AnalyticsEventRepo } from './analytics-event.repo';

const databaseUrl = process.env.AKASHA_MIGRATION_TEST_DATABASE_URL?.trim();
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres('AnalyticsEventRepo space counts', () => {
  it('excludes default personal spaces from counts and includes them in rankings', async () => {
    const db = new Kysely<DbInterface>({
      dialect: new PostgresJSDialect({
        postgres: postgres(normalizePostgresUrl(databaseUrl!), { max: 1 }),
      }),
      plugins: [new CamelCasePlugin()],
    });
    try {
      await sql`create temp table spaces (
        id text primary key, workspace_id text, personal_owner_id text,
        is_default_personal boolean, created_at timestamptz, deleted_at timestamptz,
        name text, slug text, logo text
      )`.execute(db);
      await sql`create temp table analytics_events (
        workspace_id text, user_id text, event text, space_id text, page_id text,
        metadata jsonb, created_at timestamptz
      )`.execute(db);
      await sql`create temp table pages (
        id text primary key, workspace_id text, created_at timestamptz, deleted_at timestamptz,
        space_id text, title text, icon text, slug_id text
      )`.execute(db);
      await sql`create temp table comments (like pages)`.execute(db);
      await sql`create temp table page_history (like pages)`.execute(db);
      await sql`create temp table users (
        like pages, user_type text, deactivated_at timestamptz
      )`.execute(db);
      await sql`create temp table ai_chat_messages (
        like pages, role text, user_id text
      )`.execute(db);
      await sql`insert into spaces
        (id, workspace_id, personal_owner_id, is_default_personal, created_at, slug, deleted_at)
        values
          ('public', 'workspace', null, false, '2026-11-09T00:00:00Z', 'public', null),
          ('private', 'workspace', 'user', false, '2026-11-09T00:00:00Z', 'private', null),
          ('default', 'workspace', 'user', true, '2026-11-09T00:00:00Z', 'default', null),
          ('deleted', 'workspace', null, false, '2026-11-08T00:00:00Z', 'deleted', '2026-11-09T02:00:00Z'),
          ('other', 'other', 'user', false, '2026-11-09T00:00:00Z', 'other', null)
      `.execute(db);
      await sql`insert into pages (id, workspace_id, space_id, slug_id, deleted_at)
        values
          ('page-public', 'workspace', 'public', 'page-public', null),
          ('page-private', 'workspace', 'private', 'page-private', null),
          ('page-default', 'workspace', 'default', 'page-default', null),
          ('page-deleted', 'workspace', 'deleted', 'page-deleted', null),
          ('page-other', 'other', 'other', 'page-other', null)
      `.execute(db);
      await sql`insert into analytics_events
        (workspace_id, user_id, event, space_id, page_id, metadata, created_at)
        values
          ('workspace', 'user', 'page_view', 'public', 'page-public', null, '2026-11-09T00:00:00Z'),
          ('workspace', 'user', 'page_view', 'private', 'page-private', null, '2026-11-09T00:00:00Z'),
          ('workspace', 'user', 'page_view', 'default', 'page-default', null, '2026-11-09T00:00:00Z'),
          ('workspace', 'user', 'page_view', 'deleted', 'page-deleted', null, '2026-11-09T00:00:00Z'),
          ('other', 'user', 'page_view', 'other', 'page-other', null, '2026-11-09T00:00:00Z'),
          ('workspace', 'user', 'space_deleted', 'deleted-public', null,
            '{"spaceCreatedAt":"2026-11-08T00:00:00Z","isPersonalSpace":false,"isDefaultPersonal":false}', '2026-11-10T00:00:00Z'),
          ('workspace', 'user', 'space_deleted', 'deleted-private', null,
            '{"spaceCreatedAt":"2026-11-09T00:00:00Z","isPersonalSpace":true,"isDefaultPersonal":false}', '2026-11-10T00:00:00Z'),
          ('workspace', 'user', 'space_deleted', 'deleted-legacy', null,
            '{"spaceCreatedAt":"2026-11-08T00:00:00Z"}', '2026-11-10T00:00:00Z')
      `.execute(db);
      const repo = new AnalyticsEventRepo(db);
      const range = {
        workspaceId: 'workspace',
        from: new Date('2026-11-08T16:00:00Z'),
        to: new Date('2026-11-09T16:00:00Z'),
      };

      await expect(repo.summarize(range)).resolves.toMatchObject({
        totalSpaces: 2,
        newSpaces: 3,
      });
      await expect(repo.dailySeries(range)).resolves.toMatchObject([
        {
          date: '2026-11-09',
          newSpaces: 3,
          spaceCount: 4,
        },
      ]);
      await expect(repo.topSpaces(range)).resolves.toMatchObject([
        { spaceId: 'default', pv: 1, uv: 1 },
        { spaceId: 'private', pv: 1, uv: 1 },
        { spaceId: 'public', pv: 1, uv: 1 },
      ]);
      await expect(repo.topPages(range)).resolves.toMatchObject([
        { pageId: 'page-default', spaceId: 'default', pv: 1, uv: 1 },
        { pageId: 'page-private', spaceId: 'private', pv: 1, uv: 1 },
        { pageId: 'page-public', spaceId: 'public', pv: 1, uv: 1 },
      ]);
      await expect(
        repo.topPages({ ...range, spaceId: 'private' }),
      ).resolves.toMatchObject([
        { pageId: 'page-private', spaceId: 'private', pv: 1, uv: 1 },
      ]);
    } finally {
      await db.destroy();
    }
  });
});
