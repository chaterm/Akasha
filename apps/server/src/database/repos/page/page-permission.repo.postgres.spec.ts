jest.mock('../../../collaboration/collaboration.gateway', () => ({
  CollaborationGateway: class CollaborationGateway {},
}));

import { CamelCasePlugin, Kysely, sql } from 'kysely';
import { PostgresJSDialect } from 'kysely-postgres-js';
import * as postgres from 'postgres';
import { normalizePostgresUrl } from '../../../common/helpers';
import { PagePermissionRepo } from './page-permission.repo';
import { LabelRepo, LabelType } from '../label/label.repo';
import { SpaceMemberRepo } from '../space/space-member.repo';
import { SearchService } from '../../../core/search/search.service';
import { McpService } from '../../../core/mcp/mcp.service';
import { PageService } from '../../../core/page/services/page.service';
import { PageRepo } from './page.repo';
import SpaceAbilityFactory from '../../../core/casl/abilities/space-ability.factory';
import { UserRole } from '../../../common/helpers/types/permission';

const databaseUrl = process.env.AKASHA_MIGRATION_TEST_DATABASE_URL?.trim();
const describePostgres = databaseUrl ? describe : describe.skip;

const ids = {
  space: '00000000-0000-4000-8000-000000000001',
  userA: '00000000-0000-4000-8000-000000000101',
  userB: '00000000-0000-4000-8000-000000000102',
  userC: '00000000-0000-4000-8000-000000000103',
  group: '00000000-0000-4000-8000-000000000201',
  root: '00000000-0000-4000-8000-000000000301',
  parent: '00000000-0000-4000-8000-000000000302',
  leaf: '00000000-0000-4000-8000-000000000303',
  standalone: '00000000-0000-4000-8000-000000000304',
  rootAccess: '00000000-0000-4000-8000-000000000401',
  parentAccess: '00000000-0000-4000-8000-000000000402',
  standaloneAccess: '00000000-0000-4000-8000-000000000403',
};

describePostgres('PagePermissionRepo PostgreSQL recursive access', () => {
  const schema = `akasha_page_permission_${process.pid}_${Date.now()}`;
  let client: ReturnType<typeof postgres>;
  let db: Kysely<unknown>;
  let repo: PagePermissionRepo;

  beforeAll(async () => {
    client = postgres(normalizePostgresUrl(databaseUrl!), {
      max: 1,
      onnotice: () => {},
    });
    db = new Kysely({
      dialect: new PostgresJSDialect({ postgres: client }),
      plugins: [new CamelCasePlugin()],
    });
    await sql.raw(`create schema "${schema}"`).execute(db);
    await sql.raw(`set search_path to "${schema}"`).execute(db);
    await createFixture(db);
    repo = new PagePermissionRepo(db as never, undefined, undefined);
  });

  afterAll(async () => {
    if (!db) return;
    await sql.raw(`drop schema if exists "${schema}" cascade`).execute(db);
    await db.destroy();
  });

  beforeEach(async () => {
    await sql`
      truncate table page_permissions, group_users, page_access, page_labels, labels, attachments, pages, space_members, users, spaces
    `.execute(db);
  });

  it('preserves page count and order in an unrestricted space', async () => {
    await insertPage(db, ids.root);
    await insertPage(db, ids.standalone);

    await expect(
      repo.filterAccessiblePageIds({
        pageIds: [ids.standalone, ids.root],
        userId: ids.userA,
        spaceId: ids.space,
      }),
    ).resolves.toEqual([ids.standalone, ids.root]);
  });

  it('inherits personal and group grants with their respective roles', async () => {
    await sql`
      insert into space_members values (${ids.space}::uuid, ${ids.userA}::uuid, null, 'collaborator'),
        (${ids.space}::uuid, null, ${ids.group}::uuid, 'collaborator')
    `.execute(db);
    await addGroupUser(db, ids.group, ids.userB);
    await insertPage(db, ids.parent);
    await insertPage(db, ids.leaf, ids.parent);
    await insertPage(db, ids.standalone);
    await expect(filter(repo, ids.standalone, ids.userA)).resolves.toEqual([]);
    await expect(filter(repo, ids.parent, ids.userB)).resolves.toEqual([]);

    await restrictPage(db, ids.parentAccess, ids.parent);
    await grantUser(db, ids.parentAccess, ids.userA);
    await grantGroup(db, ids.parentAccess, ids.group, 'writer');

    const pageIds = [ids.standalone, ids.leaf, ids.parent];
    await expect(
      repo.filterAccessiblePageIdsWithPermissions(pageIds, ids.userA),
    ).resolves.toEqual(
      expect.arrayContaining([
        { id: ids.parent, canEdit: false },
        { id: ids.leaf, canEdit: false },
      ]),
    );
    await expect(
      repo.filterAccessiblePageIdsWithPermissions(pageIds, ids.userB),
    ).resolves.toEqual(
      expect.arrayContaining([
        { id: ids.parent, canEdit: true },
        { id: ids.leaf, canEdit: true },
      ]),
    );
    await expect(filter(repo, ids.standalone, ids.userB)).resolves.toEqual([]);
    await expect(
      repo.canUserEditPage(ids.userB, ids.leaf, true),
    ).resolves.toMatchObject({ canAccess: true, canEdit: true });
    await expect(
      repo.canUserEditPage(ids.userB, ids.parent, true),
    ).resolves.toMatchObject({ canAccess: true, canEdit: true });
    await expect(
      repo.getUserIdsWithPageAccess(ids.leaf, [ids.userA, ids.userB]),
    ).resolves.toEqual([ids.userA, ids.userB]);

    await restrictPage(db, ids.standaloneAccess, ids.leaf);
    await expect(filter(repo, ids.leaf, ids.userB)).resolves.toEqual([]);
    await expect(
      repo.canUserEditPage(ids.userB, ids.leaf, true),
    ).resolves.toMatchObject({
      canAccess: false,
      canEdit: false,
    });
    await grantGroup(db, ids.standaloneAccess, ids.group, 'reader');
    await expect(
      repo.canUserEditPage(ids.userB, ids.leaf, true),
    ).resolves.toMatchObject({
      canAccess: true,
      canEdit: false,
    });

    // A higher role via another membership preserves existing inheritance.
    await sql`insert into space_members values (${ids.space}::uuid, ${ids.userB}::uuid, null, 'reader')`.execute(
      db,
    );
    await expect(filter(repo, ids.leaf, ids.userB)).resolves.toEqual([
      ids.leaf,
    ]);
    await expect(filter(repo, ids.standalone, ids.userB)).resolves.toEqual([
      ids.standalone,
    ]);
  });

  it('allows an explicitly shared child under an unrestricted parent, but enforces restricted ancestors and revocation', async () => {
    await sql`insert into space_members values (${ids.space}::uuid, ${ids.userA}::uuid, null, 'collaborator')`.execute(
      db,
    );
    await insertPage(db, ids.parent);
    await insertPage(db, ids.leaf, ids.parent);
    await restrictPage(db, ids.standaloneAccess, ids.leaf);
    await grantUser(db, ids.standaloneAccess, ids.userA);
    await expect(filter(repo, ids.parent, ids.userA)).resolves.toEqual([]);
    await expect(filter(repo, ids.leaf, ids.userA)).resolves.toEqual([
      ids.leaf,
    ]);
    await expect(
      repo.getUserIdsWithPageAccess(ids.leaf, [ids.userA], ids.space),
    ).resolves.toEqual([ids.userA]);
    await restrictPage(db, ids.parentAccess, ids.parent);
    await expect(filter(repo, ids.leaf, ids.userA)).resolves.toEqual([]);
    await grantUser(db, ids.parentAccess, ids.userA);
    await expect(
      repo.canUserEditPage(ids.userA, ids.leaf, true),
    ).resolves.toMatchObject({ canAccess: true, canEdit: false });
    await sql`delete from page_permissions where page_access_id = ${ids.standaloneAccess}::uuid`.execute(
      db,
    );
    await expect(
      repo.canUserEditPage(ids.userA, ids.leaf, true),
    ).resolves.toMatchObject({ canAccess: false, canEdit: false });
  });

  it('filters assigned pages before the limit and removes inaccessible parent metadata', async () => {
    await sql`insert into space_members values (${ids.space}::uuid, ${ids.userA}::uuid, null, 'collaborator')`.execute(
      db,
    );
    await insertPage(db, ids.root);
    await insertPage(db, ids.parent, ids.root);
    await insertPage(db, ids.leaf, ids.parent);
    await insertPage(db, ids.standalone);
    await restrictPage(db, ids.standaloneAccess, ids.standalone);
    await restrictPage(db, ids.parentAccess, ids.leaf);
    await grantUser(db, ids.parentAccess, ids.userA);
    const result = await sql<{ id: string; parentPageId: string | null }>`
      select pages.id, ${repo.scopedParentPageId(ids.userA)}
      from pages
      where ${repo.scopedPageListFilter(ids.userA)}
      order by pages.id limit 1
    `.execute(db);
    expect(result.rows).toEqual([{ id: ids.leaf, parentPageId: null }]);
    // A restriction on a different subtree does not affect the shared child.
    // A restriction on the actual parent does block the child until granted.
    await restrictPage(db, ids.rootAccess, ids.parent);
    const blocked =
      await sql`select id from pages where ${repo.assignedReadablePage(ids.userA)}`.execute(
        db,
      );
    expect(blocked.rows).toEqual([]);
    await grantUser(db, ids.rootAccess, ids.userA);
    const children = await sql<{ id: string; parentPageId: string }>`
      select pages.id, ${repo.scopedParentPageId(ids.userA)} from pages
      where pages.parent_page_id = ${ids.parent}::uuid and ${repo.assignedReadablePage(ids.userA)}`.execute(
      db,
    );
    expect(children.rows).toEqual([{ id: ids.leaf, parentPageId: ids.parent }]);
  });

  it('shows the authorized subtree and hides ancestors above its shared root', async () => {
    const service: PageService = Object.create(PageService.prototype);
    Object.assign(service, {
      db,
      pageRepo: new PageRepo(db as never, undefined, undefined),
      pagePermissionRepo: repo,
    });
    await sql`insert into space_members values (${ids.space}::uuid, ${ids.userA}::uuid, null, 'collaborator')`.execute(
      db,
    );
    await insertPage(db, ids.root);
    await insertPage(db, ids.parent, ids.root);
    await insertPage(db, ids.leaf, ids.parent);
    await insertPage(db, ids.standalone, ids.leaf);
    await restrictPage(db, ids.parentAccess, ids.parent);
    await grantUser(db, ids.parentAccess, ids.userA);
    await restrictPage(db, ids.standaloneAccess, ids.standalone);

    const pagination = { limit: 10, query: '', adminView: false };
    const list = (pageId?: string) =>
      service.getSidebarPages(
        ids.space,
        pagination,
        pageId,
        ids.userA,
        false,
        true,
      );
    const sidebarItems = (items: Awaited<ReturnType<typeof list>>['items']) =>
      items.map(({ id, parentPageId, hasChildren }) => ({
        id,
        parentPageId,
        hasChildren,
      }));
    const parent = { id: ids.parent, parentPageId: null, hasChildren: true };
    const leaf = { id: ids.leaf, parentPageId: ids.parent, hasChildren: false };
    expect(sidebarItems((await list()).items)).toEqual([parent]);
    expect(sidebarItems((await list(ids.parent)).items)).toEqual([leaf]);
    expect((await list(ids.leaf)).items).toEqual([]);
    expect(
      sidebarItems(await service.getPageBreadCrumbs(ids.leaf, ids.userA)),
    ).toEqual([parent, leaf]);
    await expect(
      repo.getAssignedPageParentId(ids.userA, ids.root),
    ).resolves.toBeNull();
    await expect(
      repo.getAssignedPageParentId(ids.userA, ids.parent),
    ).resolves.toBe(ids.parent);
    await sql`delete from page_permissions where page_access_id = ${ids.parentAccess}::uuid`.execute(
      db,
    );
    expect((await list()).items).toEqual([]);
    await expect(
      repo.canUserEditPage(ids.userA, ids.leaf, true),
    ).resolves.toMatchObject({ canAccess: false });
  });

  it('rechecks the effective role of existing space sockets', async () => {
    await sql`insert into spaces values (${ids.space}::uuid, ${ids.space}::uuid)`.execute(
      db,
    );
    await sql`insert into users values
      (${ids.userA}::uuid, 'member', ${ids.space}::uuid),
      (${ids.userB}::uuid, 'member', ${ids.space}::uuid),
      (${ids.userC}::uuid, 'member', ${ids.space}::uuid)`.execute(db);
    await sql`insert into space_members values
      (${ids.space}::uuid, null, ${ids.group}::uuid, 'collaborator'),
      (${ids.space}::uuid, ${ids.userB}::uuid, null, 'reader')`.execute(db);
    await addGroupUser(db, ids.group, ids.userA);
    await addGroupUser(db, ids.group, ids.userB);
    const members = await repo.getSpaceSocketAccess(ids.space, [
      ids.userA,
      ids.userB,
      ids.userC,
    ]);
    expect(
      new Map(
        members.map(({ userId, assignedOnly }) => [userId, assignedOnly]),
      ),
    ).toEqual(
      new Map([
        [ids.userA, true],
        [ids.userB, false],
      ]),
    );
  });

  it.each([undefined, ids.space])(
    'paginates label results using only accessible pages (space: %s)',
    async (spaceId) => {
      const labelRepo = new LabelRepo(
        db as never,
        new SpaceMemberRepo(db as never, undefined, undefined),
        repo,
      );
      await sql`insert into spaces (id, workspace_id) values (${ids.space}::uuid, ${ids.space}::uuid)`.execute(
        db,
      );
      await sql`insert into space_members values (${ids.space}::uuid, ${ids.userA}::uuid, null, 'collaborator')`.execute(
        db,
      );
      await insertPage(db, ids.root);
      await insertPage(db, ids.parent);
      await insertPage(db, ids.leaf, ids.parent);
      await insertPage(db, ids.standalone);
      await restrictPage(db, ids.rootAccess, ids.root);
      await restrictPage(db, ids.parentAccess, ids.parent);
      await restrictPage(db, ids.standaloneAccess, ids.leaf);
      await grantUser(db, ids.rootAccess, ids.userA);
      await grantUser(db, ids.parentAccess, ids.userA);
      await grantUser(db, ids.standaloneAccess, ids.userA);
      await sql`insert into labels values (${ids.group}::uuid, 'label', 'page')`.execute(
        db,
      );
      await sql`insert into page_labels (page_id, label_id) select id, ${ids.group}::uuid from pages`.execute(
        db,
      );

      const list = (cursor?: string) =>
        labelRepo.findPagesByLabelId(ids.group, ids.userA, {
          spaceId,
          pagination: { limit: 2, cursor, query: '', adminView: false },
        });
      const first = await list();
      expect(first.items.map(({ id }) => id)).toEqual([ids.leaf, ids.parent]);
      const cursor = new URLSearchParams(
        Buffer.from(first.meta.nextCursor!, 'base64url').toString('utf8'),
      );
      expect(cursor.get('id')).toBe(ids.parent);

      const second = await list(first.meta.nextCursor);
      expect(second.items.map(({ id }) => id)).toEqual([ids.root]);
      expect(second.meta.nextCursor).toBeNull();
    },
  );

  it('lists only labels on pages a collaborator can currently read', async () => {
    const labelRepo = new LabelRepo(
      db as never,
      new SpaceMemberRepo(db as never, undefined, undefined),
      repo,
    );
    await sql`insert into spaces (id, workspace_id) values (${ids.space}::uuid, ${ids.space}::uuid)`.execute(
      db,
    );
    await sql`insert into space_members values (${ids.space}::uuid, ${ids.userA}::uuid, null, 'collaborator')`.execute(
      db,
    );
    await insertPage(db, ids.root);
    await insertPage(db, ids.parent);
    await insertPage(db, ids.leaf, ids.parent);
    await restrictPage(db, ids.parentAccess, ids.parent);
    await grantUser(db, ids.parentAccess, ids.userA);
    await sql`
      insert into labels (id, name, type, workspace_id) values
        (${ids.rootAccess}::uuid, 'hidden', 'page', ${ids.space}::uuid),
        (${ids.standaloneAccess}::uuid, 'visible', 'page', ${ids.space}::uuid)
    `.execute(db);
    await sql`
      insert into page_labels (page_id, label_id) values
        (${ids.root}::uuid, ${ids.rootAccess}::uuid),
        (${ids.leaf}::uuid, ${ids.standaloneAccess}::uuid)
    `.execute(db);

    const list = () =>
      labelRepo.findLabels(ids.space, ids.userA, LabelType.PAGE, {
        limit: 1,
        query: '',
        adminView: false,
      });
    const result = await list();
    expect(result.items.map(({ name }) => name)).toEqual(['visible']);
    expect(result.meta.hasNextPage).toBe(false);

    await sql`delete from page_permissions where page_access_id = ${ids.parentAccess}::uuid`.execute(
      db,
    );
    expect((await list()).items).toEqual([]);
  });

  it.each([undefined, ids.space])(
    'applies page access before limiting HTTP and MCP attachment hits (space: %s)',
    async (spaceId) => {
      const spaceMemberRepo = new SpaceMemberRepo(
        db as never,
        undefined,
        undefined,
      );
      const searchService = new SearchService(
        db as never,
        undefined,
        undefined,
        spaceMemberRepo,
        repo,
      );
      const mcpService: McpService = Object.create(McpService.prototype);
      Object.assign(mcpService, {
        db,
        pagePermissionRepo: repo,
        spaceMemberRepo,
        spaceAbility: new SpaceAbilityFactory(spaceMemberRepo, undefined),
      });
      await sql`insert into spaces (id, workspace_id) values (${ids.space}::uuid, ${ids.space}::uuid)`.execute(
        db,
      );
      await sql`insert into space_members values (${ids.space}::uuid, ${ids.userA}::uuid, null, 'collaborator')`.execute(
        db,
      );
      await insertPage(db, ids.root);
      await insertPage(db, ids.parent);
      await insertPage(db, ids.leaf, ids.parent);
      await restrictPage(db, ids.parentAccess, ids.parent);
      await grantUser(db, ids.parentAccess, ids.userA);
      await sql`
      insert into attachments (file_name, page_id, space_id, workspace_id)
      select 'a-guide-' || n || '.pdf', ${ids.root}::uuid, ${ids.space}::uuid, ${ids.space}::uuid
      from generate_series(1, 12) as n
    `.execute(db);
      await sql`
      insert into attachments (file_name, page_id, space_id, workspace_id, text_content) values
        ('notes.pdf', ${ids.leaf}::uuid, ${ids.space}::uuid, ${ids.space}::uuid, 'guide'),
        ('y-guide.pdf', ${ids.leaf}::uuid, ${ids.space}::uuid, ${ids.space}::uuid, null),
        ('z-guide.pdf', ${ids.leaf}::uuid, ${ids.space}::uuid, ${ids.space}::uuid, null)
    `.execute(db);

      const search = (offset: number) =>
        searchService.searchAttachments(
          { query: 'guide', spaceId, limit: 1, offset },
          {
            userId: ids.userA,
            userRole: UserRole.MEMBER,
            workspaceId: ids.space,
          },
        );
      expect((await search(0)).items.map(({ fileName }) => fileName)).toEqual([
        'y-guide.pdf',
      ]);
      expect((await search(1)).items.map(({ fileName }) => fileName)).toEqual([
        'z-guide.pdf',
      ]);

      const ctx = {
        user: { id: ids.userA, role: UserRole.MEMBER },
        workspace: { id: ids.space },
      };
      const result = await mcpService['searchAttachments'](ctx as never, {
        query: 'guide',
        spaceId,
        limit: 1,
      });
      expect(result.items.map(({ fileName }) => fileName)).toEqual([
        'notes.pdf',
      ]);
    },
  );

  it('enforces a restriction placed directly on the requested page', async () => {
    await insertPage(db, ids.standalone);
    await restrictPage(db, ids.standaloneAccess, ids.standalone);
    await grantUser(db, ids.standaloneAccess, ids.userA);

    await expect(filter(repo, ids.standalone, ids.userA)).resolves.toEqual([
      ids.standalone,
    ]);
    await expect(filter(repo, ids.standalone, ids.userB)).resolves.toEqual([]);
  });

  it('inherits a restricted parent and accepts a group grant', async () => {
    await insertPage(db, ids.parent);
    await insertPage(db, ids.leaf, ids.parent);
    await restrictPage(db, ids.parentAccess, ids.parent);
    await grantGroup(db, ids.parentAccess, ids.group);
    await addGroupUser(db, ids.group, ids.userB);

    await expect(filter(repo, ids.leaf, ids.userB)).resolves.toEqual([
      ids.leaf,
    ]);
    await expect(filter(repo, ids.leaf, ids.userC)).resolves.toEqual([]);
  });

  it('requires permission on every restricted ancestor', async () => {
    await insertPage(db, ids.root);
    await insertPage(db, ids.parent, ids.root);
    await insertPage(db, ids.leaf, ids.parent);
    await restrictPage(db, ids.rootAccess, ids.root);
    await restrictPage(db, ids.parentAccess, ids.parent);
    await grantUser(db, ids.rootAccess, ids.userA);

    await expect(filter(repo, ids.leaf, ids.userA)).resolves.toEqual([]);

    await grantUser(db, ids.parentAccess, ids.userA);
    await expect(filter(repo, ids.leaf, ids.userA)).resolves.toEqual([
      ids.leaf,
    ]);
  });

  it('identifies all blocking levels using the same grants as ordinary page access', async () => {
    const uncachedRepo = new PagePermissionRepo(db as never, undefined, {
      get: jest.fn(),
      set: jest.fn(),
    } as never);
    await insertPage(db, ids.root);
    await insertPage(db, ids.parent, ids.root);
    await insertPage(db, ids.leaf, ids.parent);
    await restrictPage(db, ids.rootAccess, ids.root);
    await restrictPage(db, ids.parentAccess, ids.parent);
    await restrictPage(db, ids.standaloneAccess, ids.leaf);
    await grantUser(db, ids.parentAccess, ids.userA);

    await expect(
      uncachedRepo.canUserAccessPage(ids.userA, ids.leaf),
    ).resolves.toBe(false);
    await expect(
      uncachedRepo.findPagesBlockingAccess(ids.userA, ids.leaf),
    ).resolves.toEqual([
      { id: ids.root, title: null, isAncestor: true },
      { id: ids.leaf, title: null, isAncestor: false },
    ]);

    await grantGroup(db, ids.rootAccess, ids.group);
    await grantGroup(db, ids.standaloneAccess, ids.group, 'writer');
    await addGroupUser(db, ids.group, ids.userA);

    await expect(
      uncachedRepo.canUserEditPage(ids.userA, ids.leaf),
    ).resolves.toEqual({
      hasAnyRestriction: true,
      canAccess: true,
      canEdit: true,
    });
    await expect(
      uncachedRepo.findPagesBlockingAccess(ids.userA, ids.leaf),
    ).resolves.toEqual([]);
  });
});

async function createFixture(db: Kysely<unknown>): Promise<void> {
  await sql`create table users (id uuid primary key, role varchar not null, workspace_id uuid not null, name text, avatar_url text)`.execute(
    db,
  );
  await sql`create table spaces (id uuid primary key, workspace_id uuid not null, name text, slug text, logo text)`.execute(
    db,
  );
  await sql`create table space_members (space_id uuid not null, user_id uuid, group_id uuid, role varchar not null)`.execute(
    db,
  );
  await sql`
    create table pages (
      id uuid primary key,
      title text,
      slug_id text,
      icon text,
      position text not null default 'a0',
      creator_id uuid,
      created_at timestamptz,
      updated_at timestamptz not null default '2026-01-01',
      deleted_at timestamptz,
      parent_page_id uuid null references pages(id) on delete cascade,
      space_id uuid not null,
      workspace_id uuid not null
    )
  `.execute(db);
  await sql`
    create table page_access (
      id uuid primary key,
      page_id uuid not null unique references pages(id) on delete cascade,
      space_id uuid not null
    )
  `.execute(db);
  await sql`
    create table page_permissions (
      id bigint generated always as identity primary key,
      page_access_id uuid not null references page_access(id) on delete cascade,
      user_id uuid null,
      group_id uuid null,
      role varchar not null
    )
  `.execute(db);
  await sql`
    create table group_users (
      id bigint generated always as identity primary key,
      group_id uuid not null,
      user_id uuid not null
    )
  `.execute(db);
  await sql`create table labels (id uuid primary key, name text, type varchar, workspace_id uuid, created_at timestamptz, updated_at timestamptz)`.execute(
    db,
  );
  await sql`create table page_labels (id bigint generated always as identity primary key, page_id uuid not null, label_id uuid not null)`.execute(
    db,
  );
  await sql`
    create table attachments (
      id uuid primary key default gen_random_uuid(),
      file_name text not null,
      file_size bigint,
      file_ext text,
      mime_type text,
      type text default 'file',
      creator_id uuid,
      page_id uuid references pages(id),
      space_id uuid,
      workspace_id uuid not null,
      text_content text,
      created_at timestamptz,
      updated_at timestamptz,
      deleted_at timestamptz
    )
  `.execute(db);
}

async function insertPage(
  db: Kysely<unknown>,
  pageId: string,
  parentPageId?: string,
): Promise<void> {
  await sql`
    insert into pages (id, parent_page_id, space_id, workspace_id)
    values (${pageId}::uuid, ${parentPageId ?? null}::uuid, ${ids.space}::uuid, ${ids.space}::uuid)
  `.execute(db);
}

async function restrictPage(
  db: Kysely<unknown>,
  pageAccessId: string,
  pageId: string,
): Promise<void> {
  await sql`
    insert into page_access (id, page_id, space_id)
    values (${pageAccessId}::uuid, ${pageId}::uuid, ${ids.space}::uuid)
  `.execute(db);
}

async function grantUser(
  db: Kysely<unknown>,
  pageAccessId: string,
  userId: string,
): Promise<void> {
  await sql`
    insert into page_permissions (page_access_id, user_id, role)
    values (${pageAccessId}::uuid, ${userId}::uuid, 'reader')
  `.execute(db);
}

async function grantGroup(
  db: Kysely<unknown>,
  pageAccessId: string,
  groupId: string,
  role: 'reader' | 'writer' = 'reader',
): Promise<void> {
  await sql`
    insert into page_permissions (page_access_id, group_id, role)
    values (${pageAccessId}::uuid, ${groupId}::uuid, ${role})
  `.execute(db);
}

async function addGroupUser(
  db: Kysely<unknown>,
  groupId: string,
  userId: string,
): Promise<void> {
  await sql`
    insert into group_users (group_id, user_id)
    values (${groupId}::uuid, ${userId}::uuid)
  `.execute(db);
}

function filter(
  repo: PagePermissionRepo,
  pageId: string,
  userId: string,
): Promise<string[]> {
  return repo.filterAccessiblePageIds({
    pageIds: [pageId],
    userId,
    spaceId: ids.space,
  });
}
