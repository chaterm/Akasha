import { CamelCasePlugin, Kysely, sql } from 'kysely';
import { PostgresJSDialect } from 'kysely-postgres-js';
import * as postgres from 'postgres';
import { DbInterface } from '@akasha/db/types/db.interface';
import { PagePermissionRepo } from '@akasha/db/repos/page/page-permission.repo';
import { PageRepo } from '@akasha/db/repos/page/page.repo';
import { normalizePostgresUrl } from '../../../common/helpers';
import { KnowledgeAccessIndexerService } from '../../../features/llm-wiki/services/knowledge-access-indexer.service';
import {
  KnowledgeAccessPolicyRepo,
  lockKnowledgeAccessIndex,
} from './knowledge-access-policy.repo';

const databaseUrl = process.env.AKASHA_MIGRATION_TEST_DATABASE_URL?.trim();
const describePostgres = databaseUrl ? describe : describe.skip;
const workspaceId = id(1);
const otherWorkspaceId = id(2);

describePostgres(
  'KnowledgeAccessPolicyRepo PostgreSQL batch replacement',
  () => {
    const schema = `akasha_access_policy_${process.pid}_${Date.now()}`;
    const writes: string[] = [];
    let db: Kysely<DbInterface>;
    let repo: KnowledgeAccessPolicyRepo;

    beforeAll(async () => {
      const client = postgres(normalizePostgresUrl(databaseUrl!), {
        max: 2,
        connection: { search_path: schema },
        onnotice: () => {},
      });
      db = new Kysely<DbInterface>({
        dialect: new PostgresJSDialect({ postgres: client }),
        plugins: [new CamelCasePlugin()],
        log: (event) => {
          if (/^(insert|delete)\b/.test(event.query.sql)) {
            writes.push(event.query.sql);
          }
        },
      });
      await sql`create schema ${sql.id(schema)}`.execute(db);
      await createTables(db);
      repo = new KnowledgeAccessPolicyRepo(db);
    });

    afterAll(async () => {
      if (!db) return;
      await sql`drop schema if exists ${sql.id(schema)} cascade`.execute(db);
      await db.destroy();
    });

    beforeEach(async () => {
      await sql`truncate knowledge_source_access_policy,
      knowledge_source_access_requirements, knowledge_source_access_principals`.execute(
        db,
      );
    });

    it('replaces a 200-page batch in five writes and scopes deletes to the workspace', async () => {
      const old = snapshot(100, 'old');
      await repo.replacePolicySnapshots(workspaceId, [
        old,
        snapshot(500, 'outside'),
      ]);
      await repo.replacePolicySnapshots(otherWorkspaceId, [old]);
      await db
        .updateTable('knowledgeSourceAccessPolicy')
        .set({ staleAt: new Date(), policyVersion: 2 })
        .where('workspaceId', '=', workspaceId)
        .where('sourcePageId', '=', old.sourcePageId)
        .execute();

      const snapshots = Array.from({ length: 200 }, (_, index) =>
        snapshot(100 + index, 'rebuilt'),
      );
      snapshots[0].requirements = [];
      snapshots[0].restrictedAncestorCount = 0;
      snapshots[1].requirements[0].principals = [];
      writes.length = 0;
      await repo.replacePolicySnapshots(workspaceId, snapshots);

      expect(writes).toHaveLength(5);
      const state = await readState(db, workspaceId);
      expect(state.policies).toHaveLength(201);
      expect(state.policies[0]).toMatchObject({
        sourcePageId: old.sourcePageId,
        policyHash: 'rebuilt-100',
        restrictedAncestorCount: 0,
        policyVersion: 2,
        staleAt: null,
      });
      expect(state.requirements).toHaveLength(200);
      expect(state.requirements[0].sourcePageId).toBe(
        snapshots[1].sourcePageId,
      );
      expect(state.principals).toHaveLength(199);
      expect(state.principals[0].sourcePageId).toBe(snapshots[2].sourcePageId);
      expect(state.principals[state.principals.length - 1].sourcePageId).toBe(
        id(500),
      );
      const otherState = await readState(db, otherWorkspaceId);
      expect(otherState.policies[0].policyHash).toBe(old.policyHash);
      expect(otherState.requirements).toHaveLength(1);
      expect(otherState.principals).toHaveLength(1);
    });

    it('rolls back all pages when a later principal insert fails', async () => {
      await repo.replacePolicySnapshots(workspaceId, [
        snapshot(100, 'old'),
        snapshot(101, 'old'),
      ]);
      const before = await readState(db, workspaceId);
      const invalid = snapshot(101, 'invalid');
      invalid.requirements[0].principals = Array.from(
        { length: 1_001 },
        (_, index) => ({
          principalId: id(1_000 + index),
          principalType: 'user',
          role: index === 1_000 ? 'invalid' : 'reader',
        }),
      );

      await expect(
        repo.replacePolicySnapshots(workspaceId, [
          snapshot(100, 'new'),
          invalid,
          snapshot(102, 'new'),
        ]),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(readState(db, workspaceId)).resolves.toEqual(before);
    });

    it('keeps a single consistent snapshot when overlapping batches arrive in opposite order', async () => {
      const first = [snapshot(100, 'first', 100), snapshot(101, 'first', 101)];
      const second = [
        snapshot(101, 'second', 201),
        snapshot(100, 'second', 200),
      ];
      await Promise.all([
        repo.replacePolicySnapshots(workspaceId, first),
        repo.replacePolicySnapshots(workspaceId, second),
      ]);

      const state = await readState(db, workspaceId);
      const expected =
        state.policies[0].policyHash === first[0].policyHash
          ? first
          : [...second].reverse();
      expect(state.policies.map((row) => row.policyHash)).toEqual(
        expected.map((row) => row.policyHash),
      );
      expect(state.requirements.map((row) => row.requirementId)).toEqual(
        expected.map((row) => row.requirements[0].requirementId),
      );
      expect(state.principals.map((row) => row.principalId)).toEqual(
        expected.map((row) => row.requirements[0].principals[0].principalId),
      );
    });

    it('reads page permissions after acquiring the workspace lock', async () => {
      const pageId = id(100);
      await sql`create table pages (
        id uuid primary key, workspace_id uuid, space_id uuid,
        parent_page_id uuid, deleted_at timestamptz
      )`.execute(db);
      await sql`create table page_access (id uuid primary key, page_id uuid)`.execute(
        db,
      );
      await sql`create table page_permissions (
        page_access_id uuid, user_id uuid, group_id uuid, role text
      )`.execute(db);
      await sql`insert into pages (id, workspace_id, space_id)
        values (${pageId}, ${workspaceId}, ${id(10)})`.execute(db);

      const pageRepo = new PageRepo(db, {} as never, {} as never);
      const permissionRepo = new PagePermissionRepo(
        db,
        {} as never,
        {} as never,
      );
      const indexer = new KnowledgeAccessIndexerService(
        pageRepo,
        permissionRepo,
        repo,
        db,
      );
      const findPageRefs = jest.spyOn(pageRepo, 'findExistingPageRefs');
      let rebuild: Promise<{ indexedCount: number }> | undefined;

      try {
        await db.transaction().execute(async (trx) => {
          await lockKnowledgeAccessIndex(trx, workspaceId);
          rebuild = indexer.reindexSourcePages({
            workspaceId,
            sourcePageIds: [pageId],
          });

          // Wait until the rebuild reaches the advisory lock while changes
          // from this transaction are still invisible to it.
          const deadline = Date.now() + 2_000;
          let waiting = false;
          while (!waiting && Date.now() < deadline) {
            const result = await sql<{ waiting: boolean }>`
              select exists (
                select 1 from pg_locks held
                join pg_locks waiter using (locktype, database, classid, objid, objsubid)
                where held.pid = pg_backend_pid() and held.locktype = 'advisory'
                  and held.granted and not waiter.granted
              ) as waiting
            `.execute(trx);
            waiting = result.rows[0].waiting;
            if (!waiting)
              await new Promise((resolve) => setTimeout(resolve, 10));
          }
          expect(waiting).toBe(true);
          expect(findPageRefs).not.toHaveBeenCalled();

          await sql`insert into page_access values (${id(200)}, ${pageId})`.execute(
            trx,
          );
          await sql`insert into page_permissions values
            (${id(200)}, ${id(300)}, null, 'reader')`.execute(trx);
        });
      } finally {
        await rebuild;
      }

      const state = await readState(db, workspaceId);
      expect(state.policies).toMatchObject([{ restrictedAncestorCount: 1 }]);
      expect(state.principals).toMatchObject([{ principalId: id(300) }]);
    });
  },
);

function id(value: number): string {
  return `00000000-0000-0000-0000-${String(value).padStart(12, '0')}`;
}

function snapshot(page: number, version: string, acl = page) {
  return {
    sourcePageId: id(page),
    sourceSpaceId: id(10),
    policyHash: `${version}-${page}`,
    restrictedAncestorCount: 1,
    requirements: [
      {
        requirementId: id(acl),
        restrictedPageId: id(page),
        depth: 0,
        principals: [
          { principalId: id(acl), principalType: 'user', role: 'reader' },
        ],
      },
    ],
  };
}

async function readState(db: Kysely<DbInterface>, workspaceId: string) {
  const [policies, requirements, principals] = await Promise.all([
    db
      .selectFrom('knowledgeSourceAccessPolicy')
      .selectAll()
      .where('workspaceId', '=', workspaceId)
      .orderBy('sourcePageId')
      .execute(),
    db
      .selectFrom('knowledgeSourceAccessRequirements')
      .selectAll()
      .where('workspaceId', '=', workspaceId)
      .orderBy('sourcePageId')
      .execute(),
    db
      .selectFrom('knowledgeSourceAccessPrincipals')
      .selectAll()
      .where('workspaceId', '=', workspaceId)
      .orderBy('sourcePageId')
      .execute(),
  ]);
  return { policies, requirements, principals };
}

async function createTables(db: Kysely<DbInterface>) {
  await sql`
    create table knowledge_source_access_policy (
      workspace_id uuid not null,
      source_page_id uuid not null,
      source_space_id uuid not null,
      policy_hash varchar not null,
      policy_version integer not null default 1,
      restricted_ancestor_count integer not null,
      stale_at timestamptz,
      updated_at timestamptz not null default now(),
      primary key (workspace_id, source_page_id)
    )
  `.execute(db);
  await sql`
    create table knowledge_source_access_requirements (
      workspace_id uuid not null,
      source_page_id uuid not null,
      requirement_id uuid not null,
      restricted_page_id uuid not null,
      depth integer not null,
      primary key (workspace_id, source_page_id, requirement_id)
    )
  `.execute(db);
  await sql`
    create table knowledge_source_access_principals (
      workspace_id uuid not null,
      source_page_id uuid not null,
      requirement_id uuid not null,
      principal_type varchar not null,
      principal_id uuid not null,
      role varchar not null check (role in ('reader', 'writer')),
      created_at timestamptz not null default now()
    )
  `.execute(db);
}
