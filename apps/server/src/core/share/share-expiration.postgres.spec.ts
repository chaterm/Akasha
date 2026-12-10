import { NotFoundException } from '@nestjs/common';
import { Kysely, CamelCasePlugin, sql } from 'kysely';
import { PostgresJSDialect } from 'kysely-postgres-js';
import * as postgres from 'postgres';
import { validateSync } from 'class-validator';
import { ShareRepo } from '@akasha/db/repos/share/share.repo';
import { KyselyDB } from '@akasha/db/types/kysely.types';
import { up } from '../../database/migrations/20261210T100000-share-expiration';
import { ShareService } from './share.service';
import { CreateShareDto } from './dto/share.dto';

const databaseUrl = process.env.AKASHA_MIGRATION_TEST_DATABASE_URL?.trim();
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres('public share expiration', () => {
  const schema = `akasha_share_expiration_${process.pid}_${Date.now()}`;
  const workspaceId = '019a7c00-0000-7000-8000-000000000001';
  const spaceId = '019a7c00-0000-7000-8000-000000000002';
  const rootId = '019a7c00-0000-7000-8000-000000000003';
  const childId = '019a7c00-0000-7000-8000-000000000004';
  const authorId = '019a7c00-0000-7000-8000-000000000005';
  let db: KyselyDB;
  let repo: ShareRepo;
  let service: ShareService;

  beforeAll(async () => {
    db = new Kysely({
      dialect: new PostgresJSDialect({
        postgres: postgres(databaseUrl!, {
          max: 1,
          onnotice: () => {},
        }),
      }),
      plugins: [new CamelCasePlugin()],
    });
    await sql.raw(`create schema "${schema}"`).execute(db);
    await sql.raw(`set search_path to "${schema}"`).execute(db);
    await sql`
      create table pages (
        id uuid primary key, slug_id text, title text, icon text, parent_page_id uuid,
        space_id uuid, workspace_id uuid, deleted_at timestamptz
      );
      create table shares (
        id uuid primary key default gen_random_uuid(), key text not null,
        page_id uuid, include_sub_pages boolean, search_indexing boolean,
        creator_id uuid, space_id uuid, workspace_id uuid,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(), deleted_at timestamptz
      );
    `.execute(db);
    await sql`
      insert into pages (id, slug_id, title, parent_page_id, space_id, workspace_id)
      values (${rootId}, 'root', 'Root', null, ${spaceId}, ${workspaceId}),
             (${childId}, 'child', 'Child', ${rootId}, ${spaceId}, ${workspaceId})
    `.execute(db);
    await sql`
      insert into shares (key, page_id, include_sub_pages, space_id, workspace_id)
      values ('legacy-key', ${rootId}, true, ${spaceId}, ${workspaceId})
    `.execute(db);
    await up(db as Kysely<unknown>);

    repo = new ShareRepo(db, undefined);
    const pageRepo = {
      findById: async (
        pageId: string,
        opts?: { trx?: KyselyDB; withLock?: boolean },
      ) => {
        let query = (opts?.trx ?? db)
          .selectFrom('pages')
          .select(['id', 'title', 'spaceId', 'workspaceId', 'deletedAt'])
          .where('id', '=', pageId);
        if (opts?.withLock) query = query.forUpdate();
        return query.executeTakeFirstOrThrow();
      },
    };
    service = new ShareService(
      repo,
      pageRepo as never,
      { hasRestrictedAncestor: async () => false } as never,
      db,
      undefined,
      undefined,
    );
  });

  afterAll(async () => {
    if (!db) return;
    await sql.raw(`drop schema if exists "${schema}" cascade`).execute(db);
    await db.destroy();
  });

  it('keeps old permanent links and expires temporary parent and child links after republishing', async () => {
    const legacy = await repo.findById('legacy-key', { activeOnly: true });
    expect(legacy.expiresAt).toBeNull();
    expect((await service.getShareForPage(childId, workspaceId)).key).toBe(
      'legacy-key',
    );
    await repo.deleteShare(legacy.id);

    const publish = (expiresInDays: CreateShareDto['expiresInDays']) => {
      const dto = Object.assign(new CreateShareDto(), {
        pageId: rootId,
        includeSubPages: true,
        expiresInDays,
      });
      expect(validateSync(dto)).toEqual([]);
      return service.createShare({
        authUserId: authorId,
        workspaceId,
        page: { id: rootId, spaceId } as never,
        createShareDto: dto,
      });
    };
    const sharedPage = (shareId: string, pageId: string) =>
      service.getSharedPage({ shareId, pageId }, workspaceId, {
        includeContent: false,
      });
    const beforePublish = Date.now();
    const temporary = await publish(7);
    expect(
      temporary.expiresAt.getTime() - beforePublish,
    ).toBeGreaterThanOrEqual(7 * 86_400_000);
    await expect(sharedPage(temporary.key, childId)).resolves.toMatchObject({
      share: { expiresAt: temporary.expiresAt },
    });
    await expect(repo.areActive([temporary.id], workspaceId)).resolves.toBe(
      true,
    );

    await repo.updateShare({ expiresAt: new Date(0) }, temporary.id);
    await expect(repo.areActive([temporary.id], workspaceId)).resolves.toBe(
      false,
    );
    await expect(sharedPage(temporary.key, rootId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      service.getShareTree(temporary.key, workspaceId),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.lookupTransclusionForShare(temporary.key, [], workspaceId),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      repo.findById(temporary.key, { activeOnly: true }),
    ).resolves.toBeUndefined();

    const beforeRenewal = Date.now();
    const renewed = await publish(30);
    expect(renewed.expiresAt.getTime() - beforeRenewal).toBeGreaterThanOrEqual(
      30 * 86_400_000,
    );
    expect(renewed.key).not.toBe(temporary.key);
    await expect(
      repo.areActive([temporary.id, renewed.id], workspaceId),
    ).resolves.toBe(false);
    await expect(sharedPage(temporary.key, childId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(sharedPage(renewed.key, childId)).resolves.toMatchObject({
      share: { key: renewed.key, expiresAt: renewed.expiresAt },
    });
  });
});
