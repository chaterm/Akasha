import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import { CamelCasePlugin, Kysely, sql } from 'kysely';
import { PostgresJSDialect } from 'kysely-postgres-js';
import * as postgres from 'postgres';
import type { DbInterface } from '@akasha/db/types/db.interface';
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
  let db: Kysely<DbInterface>;
  let folder: string;
  const contents = new Map<string, Buffer>();
  const sha256 = (value: Buffer) =>
    createHash('sha256').update(value).digest('hex');
  const olderBytes = Buffer.from('the older revision bytes');
  const newerBytes = Buffer.from('not the older revision bytes');
  const currentId = '12345678-1234-4123-8123-123456789012';

  beforeAll(async () => {
    db = new Kysely<DbInterface>({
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
    await sql`create table attachments (id uuid primary key, file_name text, file_path text, file_ext text, file_size bigint, mime_type text, type text, creator_id text, page_id text, space_id text, ai_chat_id text, workspace_id text, created_at timestamptz, updated_at timestamptz, deleted_at timestamptz, archived_at timestamptz)`.execute(
      db,
    );
    await up(db);
    await sql`insert into attachments (id, page_id, space_id, workspace_id, type, file_name, file_path, file_size, mime_type)
      values (${currentId}, 'page', 'space', 'ws', 'file', 'old.png', 'html/current.png', ${newerBytes.length}, 'image/png')`.execute(
      db,
    );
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
      '<p>formerly&nbsp;published<br>line 2</p><p><ac:image><ri:attachment ri:filename="old.png" ri:version-at-save="1" /></ac:image></p><p><ac:image><ri:attachment ri:filename="old.png" /></ac:image></p>' +
      '<p><ac:image><ri:attachment ri:filename="removed.png" /></ac:image></p>';
    const extraAttachment = (
      id: string,
      name: string,
      year: number,
      version = 1,
      original?: string,
    ) =>
      `<object class="Attachment"><id name="id">${id}</id>
        <property name="contentStatus">current</property>
        <property name="containerContent"><id name="id">10</id></property>
        <property name="title">${name}</property>
        <property name="lastModificationDate">${year}-01-01 00:00:00</property>
        ${original ? `<property name="originalVersion"><id name="id">${original}</id></property>` : ''}
        <property name="version">${version}</property></object>`;
    await writeFile(
      path.join(folder, 'entities.xml'),
      confluenceXmlFixture
        .toString()
        .replace(
          '</hibernate-generic>',
          extraAttachment('40', 'removed.png', 2018) +
            extraAttachment('41', 'only-in-list.pdf', 2018, 2) +
            extraAttachment('42', 'later.png', 2020) +
            extraAttachment('43', 'before-rename.pdf', 2017, 1, '41') +
            '</hibernate-generic>',
        )
        .replace('<p>formerly published</p>', body)
        .replace(
          '<p>formerly published</p>',
          '<p><ac:image><ri:attachment ri:filename="old.png" ri:version-at-save="2" /></ac:image></p><ac:structured-macro ac:name="attachments" />',
        ),
    );
    const attachmentDir = path.join(folder, 'attachments/10/30');
    await mkdir(attachmentDir, { recursive: true });
    await writeFile(path.join(attachmentDir, '1'), olderBytes);
    await writeFile(path.join(attachmentDir, '2'), newerBytes);
    for (const id of ['40', '41', '42']) {
      const dir = path.join(folder, 'attachments/10', id);
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, id === '41' ? '2' : '1'), 'file-' + id);
    }
    await writeFile(path.join(folder, 'attachments/10/41/1'), 'before rename');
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
      readStream: jest.fn(async () => Readable.from([newerBytes])),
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
        attachmentVersions: 2,
        pendingAttachmentVersions: 4,
        currentAttachments: 4,
        historyOnlyAttachments: 2,
        snapshotFiles: 1,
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
    expect((await readTask('apply')).metadata).toMatchObject({
      report: { insertedFiles: 4, snapshotFiles: 1 },
    });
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
    // The unmapped XML modifier is stored by name, not as the importer.
    expect(revisions.map((x) => x.lastUpdatedById)).toEqual([
      null,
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
    expect(pageFiles.items.map((item) => item.id)).toEqual([currentId]);
    const currentLink = {
      attachmentId: currentId,
      url: `/api/files/${currentId}/old.png`,
    };
    const nodes = (revisions[0].content as { content: unknown[] }).content;
    expect(nodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'image',
          attrs: expect.objectContaining({
            attachmentId: currentId,
            src: currentLink.url,
          }),
        }),
        expect.objectContaining({
          type: 'fileList',
          content: expect.arrayContaining([
            expect.objectContaining({
              type: 'attachment',
              attrs: expect.objectContaining({
                ...currentLink,
                modifiedAt: '2019-01-02',
              }),
            }),
          ]),
        }),
      ]),
    );
    expect(JSON.stringify(revisions[1].content)).not.toContain('fileList');
    expect(JSON.stringify(revisions[0].content)).not.toContain(
      'before-rename.pdf',
    );
    expect(archived.items.map((f) => f.fileName).sort()).toEqual([
      'before-rename.pdf',
      'old.png',
      'only-in-list.pdf',
      'removed.png',
    ]);
    const [old, listFile, removed] = [
      'old.png',
      'only-in-list.pdf',
      'removed.png',
    ].map((name) => archived.items.find((f) => f.fileName === name));
    expect(JSON.stringify(revisions[1].content)).toContain(
      `/api/files/${removed.id}/removed.png`,
    );
    expect(JSON.stringify(revisions[0].content)).toContain(
      `/api/files/${removed.id}/removed.png`,
    );
    expect(JSON.stringify(revisions[0].content)).toContain(
      `/api/files/${listFile.id}/only-in-list.pdf`,
    );
    expect(contents.get(removed.filePath).toString()).toBe('file-40');
    expect(contents.get(listFile.filePath).toString()).toBe('file-41');
    expect(old.confluenceVersion).toBe(1);
    expect(old.creatorId).toBe('uploader-user');
    expect(sha256(contents.get(old.filePath))).toBe(sha256(olderBytes));
    expect(JSON.stringify(revisions[1].content)).toContain(
      `/api/files/${old.id}/old.png`,
    );
    expect(JSON.stringify(revisions[1].content)).not.toContain(
      'see attachment history',
    );
    expect(JSON.stringify(revisions[1].content)).toContain(
      'formerly\u00a0published',
    );
    expect(JSON.stringify(revisions[1].content)).toContain('line 2');
    // Reproduce text left by an older XML import without changing attachment IDs.
    await db
      .updateTable('pageHistory')
      .set({
        content: JSON.parse(
          JSON.stringify(revisions[1].content).replace('\u00a0', '&nbsp;'),
        ),
      })
      .where('id', '=', revisions[1].id)
      .execute();
    // A separate apply task still references the completed preview. Re-running
    // must stay idempotent: snapshot authors come from the XML modifier, not
    // from the page's current author, so they are unchanged on retry.
    const retry = {
      ...(await readTask('apply')),
      id: 'retry',
      metadata: { previewTaskId: 'preview' },
    };
    await db.insertInto('fileTasks').values(retry).execute();
    await service.process(folder, retry, 'same-zip');
    expect((await readTask('retry')).metadata).toMatchObject({
      report: { insertedFiles: 0, insertedVersions: 0 },
    });
    const repaired = await db
      .selectFrom('pageHistory')
      .select(['id', 'content'])
      .orderBy('id', 'desc')
      .execute();
    expect(repaired).toEqual(
      revisions.map(({ id, content }) => ({ id, content })),
    );
    expect(storage.uploadStream).toHaveBeenCalledTimes(4);
    const reauthored = await db
      .selectFrom('pageHistory')
      .select(['version', 'sourceLastUpdatedByName'])
      .orderBy('id', 'desc')
      .execute();
    expect(reauthored).toEqual([
      { version: 2, sourceLastUpdatedByName: 'Snapshot Author' },
      { version: 1, sourceLastUpdatedByName: null },
    ]);
    // Earlier builds appended a list even to revisions without an attachments macro.
    const withExtraList = JSON.parse(JSON.stringify(revisions[1].content));
    withExtraList.content.push({ type: 'fileList', content: [] });
    await db
      .updateTable('pageHistory')
      .set({ content: withExtraList })
      .where('id', '=', revisions[1].id)
      .execute();
    // Simulate a version persisted before history-only attachments were kept.
    await db
      .updateTable('pageHistory')
      .set({
        content: { type: 'doc', content: [{ type: 'paragraph' }] },
      })
      .where('id', '=', revisions[0].id)
      .execute();
    await service.process(folder, retry, 'same-zip');
    const withoutList = await db
      .selectFrom('pageHistory')
      .select('content')
      .where('id', '=', revisions[1].id)
      .executeTakeFirstOrThrow();
    expect(JSON.stringify(withoutList.content)).not.toContain('fileList');
    const restored = await db
      .selectFrom('pageHistory')
      .select('content')
      .where('id', '=', revisions[0].id)
      .executeTakeFirstOrThrow();
    expect(JSON.stringify(restored.content)).toContain(
      `/api/files/${listFile.id}/only-in-list.pdf`,
    );
    expect(JSON.stringify(restored.content)).toContain(
      `/api/files/${removed.id}/removed.png`,
    );
    expect(
      await db.selectFrom('attachments').select('id').execute(),
    ).toHaveLength(5);
    // A same-name, same-size replacement must not be linked as the original.
    storage.readStream.mockImplementation(async () =>
      Readable.from([Buffer.alloc(newerBytes.length)]),
    );
    await service.process(folder, await readTask('preview'), 'same-zip');
    expect((await readTask('preview')).metadata).toMatchObject({
      report: {
        snapshotFiles: 0,
        historyOnlyAttachments: 3,
        pendingAttachmentVersions: 1,
        unresolvedReferences: 1,
        attachmentVersions: 2,
      },
    });
    expect(storage.uploadStream).toHaveBeenCalledTimes(4);
  });
});
