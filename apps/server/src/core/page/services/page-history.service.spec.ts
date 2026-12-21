jest.mock('../../../collaboration/services/history-snapshot.service', () => ({
  HistorySnapshotService: class HistorySnapshotService {},
}));

import { PageHistoryService } from './page-history.service';

describe('PageHistoryService author display', () => {
  const createService = (repo: Record<string, jest.Mock>) =>
    new PageHistoryService(
      repo as never,
      {} as never,
      {} as never,
    );

  it('uses snapshot author name when history has an imported author override', async () => {
    const item = {
      id: 'history-1',
      lastUpdatedById: 'importer',
      sourceLastUpdatedByName: 'Snapshot Author',
      lastUpdatedBy: {
        id: 'importer',
        name: '导入用户',
        avatarUrl: 'avatar',
      },
      contributors: null,
    };
    const repo = {
      findById: jest.fn().mockResolvedValue(item),
      findPageHistoryByPageId: jest.fn().mockResolvedValue({
        items: [item],
        meta: {},
      }),
    };
    const service = createService(repo);

    await expect(service.findById('history-1')).resolves.toMatchObject({
      lastUpdatedBy: {
        id: 'importer',
        name: 'Snapshot Author',
        avatarUrl: null,
      },
    });
    await expect(
      service.findHistoryByPageId('page-1', { limit: 20 } as never),
    ).resolves.toMatchObject({
      items: [
        {
          lastUpdatedBy: {
            id: 'importer',
            name: 'Snapshot Author',
            avatarUrl: null,
          },
        },
      ],
      meta: {},
    });
  });

  it('keeps the resolved modifier when no snapshot override is present', async () => {
    const item = {
      id: 'history-2',
      lastUpdatedById: 'editor',
      sourceLastUpdatedByName: null,
      lastUpdatedBy: { id: 'editor', name: '编辑用户', avatarUrl: null },
      contributors: [],
    };
    const repo = {
      findPageHistoryByPageId: jest.fn().mockResolvedValue({
        items: [item],
        meta: {},
      }),
    };
    const service = createService(repo);

    const result = await service.findHistoryByPageId(
      'page-1',
      { limit: 20 } as never,
    );

    expect(
      (result.items[0] as unknown as { lastUpdatedBy: unknown }).lastUpdatedBy,
    ).toEqual({
      id: 'editor',
      name: '编辑用户',
      avatarUrl: null,
    });
  });
});
