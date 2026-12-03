import { KnowledgeAccessPolicyRepo } from '@akasha/db/repos/llm-wiki/knowledge-access-policy.repo';
import { PagePermissionRepo } from '@akasha/db/repos/page/page-permission.repo';
import { PageRepo } from '@akasha/db/repos/page/page.repo';
import { KnowledgeAccessIndexerService } from './knowledge-access-indexer.service';

describe('KnowledgeAccessIndexerService', () => {
  it('indexes restricted ancestors and allowed principals without expanding groups', async () => {
    const accessPolicyRepo = {
      replacePolicySnapshots: jest.fn(),
    };
    const pageRepo = {
      findExistingPageRefs: jest
        .fn()
        .mockResolvedValue([
          pageRef('page-1', 'space-1'),
          pageRef('page-2', 'space-1'),
        ]),
    };
    const service = createService({
      accessPolicyRepo,
      pageRepo,
      pages: [pageRef('page-1', 'space-1'), pageRef('page-2', 'space-1')],
      restrictedRequirements: [
        {
          sourcePageId: 'page-1',
          sourceSpaceId: 'space-1',
          restrictedAncestors: [
            {
              pageAccessId: 'access-1',
              restrictedPageId: 'restricted-1',
              depth: 0,
              permissions: [
                { userId: 'user-1', groupId: null, role: 'reader' },
                { userId: null, groupId: 'group-1', role: 'writer' },
              ],
            },
            {
              pageAccessId: 'access-empty',
              restrictedPageId: 'restricted-empty',
              depth: 1,
              permissions: [],
            },
          ],
        },
      ],
    });

    await expect(
      service.reindexSourcePages({
        workspaceId: 'workspace-1',
        sourcePageIds: ['page-1', 'page-2'],
      }),
    ).resolves.toEqual({ indexedCount: 2 });

    expect(accessPolicyRepo.replacePolicySnapshots).toHaveBeenCalledTimes(1);
    expect(pageRepo.findExistingPageRefs).toHaveBeenCalledWith(
      expect.objectContaining({ trx: expect.anything() }),
    );
    expect(accessPolicyRepo.replacePolicySnapshots).toHaveBeenCalledWith(
      'workspace-1',
      [
        expect.objectContaining({
          workspaceId: 'workspace-1',
          sourcePageId: 'page-1',
          sourceSpaceId: 'space-1',
          restrictedAncestorCount: 2,
          policyHash: expect.stringMatching(/^sha256:/),
          requirements: [
            {
              requirementId: 'access-1',
              restrictedPageId: 'restricted-1',
              depth: 0,
              principals: [
                {
                  principalType: 'group',
                  principalId: 'group-1',
                  role: 'writer',
                },
                {
                  principalType: 'user',
                  principalId: 'user-1',
                  role: 'reader',
                },
              ],
            },
            {
              requirementId: 'access-empty',
              restrictedPageId: 'restricted-empty',
              depth: 1,
              principals: [],
            },
          ],
        }),
        expect.objectContaining({
          workspaceId: 'workspace-1',
          sourcePageId: 'page-2',
          sourceSpaceId: 'space-1',
          restrictedAncestorCount: 0,
          requirements: [],
        }),
      ],
      expect.anything(),
    );
  });

  it('drops deleted or missing pages before computing requirements', async () => {
    const pagePermissionRepo = {
      findRestrictedAncestorRequirementsForPages: jest
        .fn()
        .mockResolvedValue([]),
    };
    const accessPolicyRepo = {
      replacePolicySnapshots: jest.fn(),
    };
    const service = createService({
      accessPolicyRepo,
      pagePermissionRepo,
      pages: [
        pageRef('page-1', 'space-1'),
        pageRef(
          'deleted-page',
          'space-1',
          new Date('2026-06-16T00:00:00.000Z'),
        ),
      ],
    });

    await expect(
      service.reindexSourcePages({
        workspaceId: 'workspace-1',
        sourcePageIds: ['page-1', 'deleted-page', 'missing-page'],
      }),
    ).resolves.toEqual({ indexedCount: 1 });

    expect(
      pagePermissionRepo.findRestrictedAncestorRequirementsForPages,
    ).toHaveBeenCalledWith(['page-1'], expect.anything());
    expect(accessPolicyRepo.replacePolicySnapshots).toHaveBeenCalledWith(
      'workspace-1',
      [expect.objectContaining({ sourcePageId: 'page-1' })],
      expect.anything(),
    );
  });

  it('never sends more than 200 source pages into the recursive ancestor query', async () => {
    const sourcePageIds = Array.from(
      { length: 401 },
      (_, index) => `page-${index}`,
    );
    const pageRepo = {
      findExistingPageRefs: jest
        .fn()
        .mockImplementation(async ({ pageIds }) =>
          pageIds.map((id) => pageRef(id, 'space-1')),
        ),
    };
    const pagePermissionRepo = {
      findRestrictedAncestorRequirementsForPages: jest
        .fn()
        .mockResolvedValue([]),
    };
    const accessPolicyRepo = { replacePolicySnapshots: jest.fn() };
    const service = createService({
      pageRepo,
      pagePermissionRepo,
      accessPolicyRepo,
    });

    await expect(
      service.reindexSourcePages({ workspaceId: 'workspace-1', sourcePageIds }),
    ).resolves.toEqual({ indexedCount: 401 });

    expect(
      pagePermissionRepo.findRestrictedAncestorRequirementsForPages.mock.calls.map(
        ([ids]) => ids.length,
      ),
    ).toEqual([200, 200, 1]);
    expect(accessPolicyRepo.replacePolicySnapshots).toHaveBeenCalledTimes(1);
    expect(
      accessPolicyRepo.replacePolicySnapshots.mock.calls[0][1],
    ).toHaveLength(401);
  });
});

function createService(
  overrides: {
    pages?: Array<{
      id: string;
      workspaceId: string;
      spaceId: string;
      deletedAt: Date | null;
    }>;
    restrictedRequirements?: Array<{
      sourcePageId: string;
      sourceSpaceId: string;
      restrictedAncestors: Array<{
        pageAccessId: string;
        restrictedPageId: string;
        depth: number;
        permissions: Array<{
          userId: string | null;
          groupId: string | null;
          role: string;
        }>;
      }>;
    }>;
    pageRepo?: Partial<PageRepo>;
    pagePermissionRepo?: Partial<PagePermissionRepo>;
    accessPolicyRepo?: Partial<KnowledgeAccessPolicyRepo>;
  } = {},
) {
  const pageRepo = {
    findExistingPageRefs: jest.fn().mockResolvedValue(overrides.pages ?? []),
    ...overrides.pageRepo,
  };
  const pagePermissionRepo = {
    findRestrictedAncestorRequirementsForPages: jest
      .fn()
      .mockResolvedValue(overrides.restrictedRequirements ?? []),
    ...overrides.pagePermissionRepo,
  };
  const accessPolicyRepo = {
    replacePolicySnapshots: jest.fn(),
    ...overrides.accessPolicyRepo,
  };

  return new KnowledgeAccessIndexerService(
    pageRepo as unknown as PageRepo,
    pagePermissionRepo as unknown as PagePermissionRepo,
    accessPolicyRepo as unknown as KnowledgeAccessPolicyRepo,
    {
      transaction: jest.fn().mockReturnValue({
        setIsolationLevel: jest.fn().mockReturnThis(),
        execute: (callback: (trx: never) => Promise<unknown>) =>
          callback({
            getExecutor: () => ({
              transformQuery: (node: unknown) => node,
              compileQuery: jest.fn(),
              executeQuery: jest.fn().mockResolvedValue({ rows: [] }),
            }),
          } as never),
      }),
    } as never,
  );
}

function pageRef(id: string, spaceId: string, deletedAt: Date | null = null) {
  return {
    id,
    workspaceId: 'workspace-1',
    spaceId,
    deletedAt,
  };
}
