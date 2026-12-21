import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { CamelCasePlugin, Kysely, sql } from 'kysely';
import { PostgresJSDialect } from 'kysely-postgres-js';
import * as postgres from 'postgres';
import { DB } from '@akasha/db/types/db';
import { AttachmentRepo } from '@akasha/db/repos/attachment/attachment.repo';
import { up } from '../../database/migrations/20261216T180000-confluence-history-import';
import { ImportService } from '../../integrations/import/services/import.service';
import { ConfluenceXmlHistoryService } from './confluence-xml-history.service';
import { confluenceXmlFixture } from './confluence-xml.test-fixture';

jest.mock('@sindresorhus/slugify', () => (value: string) => value);

const connection = process.env.AKASHA_MIGRATION_TEST_DATABASE_URL?.trim();
const describePostgres = connection ? describe : describe.skip;

describePostgres('Confluence history preview and apply (PostgreSQL)', () => {
  const schema = `confluence_xml_${process.pid}_${Date.now()}`;
  let db: Kysely<DB>;
  let folder: string;
  const contents = new Map<string, Buffer>();
  const sha256 = (value: Buffer) =>
    createHash('sha256').update(value).digest('hex');
  const olderBytes = Buffer.from('the older revision bytes');
  const newerBytes = Buffer.from('not the older revision bytes');

  beforeAll(async () => {
    db = new Kysely<DB>({
      dialect: new PostgresJSDialect({
        postgres: postgres(connection, { connection: { search_path: schema } }),
      }),
      plugins: [new CamelCasePlugin()],
    });
    await sql.raw(`create schema "${schema}"`).execute(db);
    await sql`create table users (id text primary key, workspace_id text, deleted_at timestamptz, name text, avatar_url text, email text, user_type text)`.execute(
      db,
    );
    await sql`create table pages (id text primary key, workspace_id text, space_id text, slug_id text, deleted_at timestamptz, content jsonb, last_updated_by_id text, source_last_updated_by_name text)`.execute(
      db,
    );
    await sql`create table file_tasks (id text primary key, type text, workspace_id text, space_id text, creator_id text, source text, status text, metadata jsonb, deleted_at timestamptz)`.execute(
      db,
    );
    await sql`create table page_history (id uuid primary key, page_id text, slug_id text, title text, version int, content jsonb, space_id text, workspace_id text, created_at timestamptz, last_updated_by_id text, source_last_updated_by_name text)`.execute(
      db,
    );
    await sql`create table attachments (id uuid primary key, file_name text, file_path text, file_ext text, file_size bigint, mime_type text, type text, creator_id text, page_id text, space_id text, ai_chat_id text, workspace_id text, created_at timestamptz, updated_at timestamptz, deleted_at timestamptz)`.execute(
      db,
    );
    await up(db);
    await sql`insert into users (id, workspace_id, email, user_type) values
      ('user', 'ws', 'importer@example.com', 'normal'),
      ('editor-user', 'ws', 'editor@example.com', 'normal'),
      ('uploader-user', 'ws', 'uploader@example.com', 'normal')`.execute(db);
    await sql`insert into pages (id, workspace_id, space_id, slug_id, content, last_updated_by_id, source_last_updated_by_name) values ('page', 'ws', 'space', 'slug', '{"original":true}', 'user', 'Snapshot Author')`.execute(
      db,
    );
    await sql`insert into file_tasks (id, type, workspace_id, space_id, creator_id, source, status, metadata) values
      ('html', 'import', 'ws', 'space', 'user', 'confluence', 'success', '{"pageMappings":[{"confluencePageId":"10","akashaPageId":"page","spaceKey":"open"}]}'),
      ('preview', 'import', 'ws', 'space', 'user', 'confluence-xml', 'processing', '{}'),
      ('apply', 'import', 'ws', 'space', 'user', 'confluence-xml', 'processing', '{"previewTaskId":"preview"}')`.execute(
      db,
    );
    folder = await mkdtemp(path.join(tmpdir(), 'confluence-xml-test-'));
    const body =
      '<p>formerly published</p><p><ac:image><ri:attachment ri:filename="old.png" ri:version-at-save="1" /></ac:image></p><p><ac:image><ri:attachment ri:filename="old.png" /></ac:image></p>';
    await writeFile(
      path.join(folder, 'entities.xml'),
      confluenceXmlFixture
        .toString()
        .replace('<p>formerly published</p>', body),
    );
    const attachmentDir = path.join(folder, 'attachments/10/30');
    await mkdir(attachmentDir, { recursive: true });
    await writeFile(path.join(attachmentDir, '1'), olderBytes);
    await writeFile(path.join(attachmentDir, '2'), newerBytes);
  });

  afterAll(async () => {
    if (folder) await rm(folder, { recursive: true, force: true });
    if (db) {
      await sql.raw(`drop schema if exists "${schema}" cascade`).execute(db);
      await db.destroy();
    }
  });

  it('previews without writes and imports only the confirmed archive, preserving files and chronological order on retries', async () => {
    const storage = {
      uploadStream: jest.fn(
        async (key: string, input: AsyncIterable<Buffer>) => {
          const chunks: Buffer[] = [];
          for await (const chunk of input) chunks.push(chunk);
          contents.set(key, Buffer.concat(chunks));
        },
      ),
      delete: jest.fn(),
    };
    const service = new ConfluenceXmlHistoryService(
      db,
      storage as never,
      ImportService.prototype as never,
      { validateCanEdit: jest.fn() } as never,
      {
        createForUser: jest.fn().mockResolvedValue({ cannot: () => false }),
      } as never,
    );
    const readTask = (id: string) =>
      db
        .selectFrom('fileTasks')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
    await service.process(folder, await readTask('preview'), 'same-zip');
    expect((await readTask('preview')).metadata).toMatchObject({
      report: {
        matchedPages: 1,
        missingBodies: 1,
        pageVersions: 2,
        attachmentVersions: 1,
        unresolvedReferences: 1,
      },
    });
    expect(await db.selectFrom('pageHistory').select('id').execute()).toEqual(
      [],
    );
    expect(storage.uploadStream).not.toHaveBeenCalled();
    await db
      .updateTable('fileTasks')
      .set({ status: 'success' })
      .where('id', '=', 'preview')
      .execute();
    await expect(
      service.process(folder, await readTask('apply'), 'changed-zip'),
    ).rejects.toThrow('run a new preview');
    await service.process(folder, await readTask('apply'), 'same-zip');
    const revisions = await db
      .selectFrom('pageHistory')
      .select([
        'id',
        'version',
        'content',
        'lastUpdatedById',
        'sourceLastUpdatedByName',
      ])
      .orderBy('id', 'desc')
      .execute();
    expect(revisions.map((x) => x.version)).toEqual([2, 1]);
    expect(revisions.map((x) => x.lastUpdatedById)).toEqual([
      'user',
      'editor-user',
    ]);
    expect(revisions.map((x) => x.sourceLastUpdatedByName)).toEqual([
      'Snapshot Author',
      null,
    ]);
    expect(
      await db.selectFrom('pages').select('content').executeTakeFirst(),
    ).toEqual({ content: { original: true } });
    const repo = new AttachmentRepo(db);
    const pageFiles = await repo.findPageAttachments('page', {
      limit: 20,
    } as never);
    const archived = await repo.findPageAttachments(
      'page',
      { limit: 20 } as never,
      true,
    );
    expect(pageFiles.items).toHaveLength(0);
    expect(archived.items).toHaveLength(1);
    const [old] = archived.items;
    expect(old.confluenceVersion).toBe(1);
    expect(old.creatorId).toBe('uploader-user');
    expect(sha256(contents.get(old.filePath))).toBe(sha256(olderBytes));
    expect(JSON.stringify(revisions[1].content)).toContain(
      `/api/files/${old.id}/old.png`,
    );
    expect(JSON.stringify(revisions[1].content)).toContain(
      'see attachment history',
    );
    // A separate apply task still references the completed preview. Re-running
    // must stay idempotent: snapshot authors come from the XML modifier, not
    // from the page's current author, so they are unchanged on retry.
    const retry = {
      ...(await readTask('apply')),
      id: 'retry',
      metadata: { previewTaskId: 'preview' },
    };
    await service.process(folder, retry, 'same-zip');
    expect(
      await db.selectFrom('pageHistory').select('id').execute(),
    ).toHaveLength(2);
    expect(storage.uploadStream).toHaveBeenCalledTimes(1);
    const reauthored = await db
      .selectFrom('pageHistory')
      .select(['version', 'sourceLastUpdatedByName'])
      .orderBy('id', 'desc')
      .execute();
    expect(reauthored).toEqual([
      { version: 2, sourceLastUpdatedByName: 'Snapshot Author' },
      { version: 1, sourceLastUpdatedByName: null },
    ]);
  });
});
