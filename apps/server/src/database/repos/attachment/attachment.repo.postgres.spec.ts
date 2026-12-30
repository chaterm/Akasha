import { CamelCasePlugin, Kysely, sql } from 'kysely';
import { PostgresJSDialect } from 'kysely-postgres-js';
import * as postgres from 'postgres';
import { AttachmentRepo } from './attachment.repo';

const url = process.env.AKASHA_MIGRATION_TEST_DATABASE_URL?.trim();
const testPostgres = url ? it : it.skip;

testPostgres(
  '文件列表改名随页面事务回滚，不修改对象路径、跨页附件和历史版本',
  async () => {
    const db = new Kysely<any>({
      dialect: new PostgresJSDialect({ postgres: postgres(url!, { max: 1 }) }),
      plugins: [new CamelCasePlugin()],
    });
    const repo = new AttachmentRepo(db);
    const name = '项目 #2, 计划.pdf';
    const rows = [
      {},
      { pageId: 'other' },
      { confluenceVersion: 1 },
      { archivedAt: new Date() },
    ].map((attrs, i) => ({
      id: `01900000-0000-7000-8000-00000000000${i}`,
      pageId: 'page',
      type: 'file',
      fileName: 'old.pdf',
      filePath: 'original-key',
      ...attrs,
    }));
    try {
      await sql`CREATE TEMP TABLE attachments (
      id uuid PRIMARY KEY, page_id text, file_name text, file_path text,
      updated_at timestamptz, deleted_at timestamptz, archived_at timestamptz,
      confluence_version int, type text
    )`.execute(db);
      await db.insertInto('attachments').values(rows).execute();
      const names = new Map(rows.map((row) => [row.id, name]));
      await expect(
        db.transaction().execute(async (trx) => {
          await repo.renamePageFiles('page', names, trx);
          const files = await repo.findCurrentPageFileAttachments('page', {
            trx,
          });
          expect(files.find((file) => file.id === rows[0].id)?.fileName).toBe(
            name,
          );
          throw new Error('rollback');
        }),
      ).rejects.toThrow('rollback');
      const read = () =>
        db
          .selectFrom('attachments')
          .select(['fileName', 'filePath'])
          .orderBy('id')
          .execute();
      expect((await read()).every((row) => row.fileName === 'old.pdf')).toBe(
        true,
      );
      await db
        .transaction()
        .execute((trx) => repo.renamePageFiles('page', names, trx));
      expect(await read()).toEqual(
        rows.map((row, i) => ({
          filePath: row.filePath,
          fileName: i === 0 ? name : row.fileName,
        })),
      );
    } finally {
      await db.destroy();
    }
  },
);
