import { SearchService } from './search.service';
import { UserRole } from '../../common/helpers/types/permission';

describe('SearchService attachment search', () => {
  it('filters and paginates readable attachments in SQL', async () => {
    const rows = [attachmentRow('attachment-visible', 'page-visible')];
    const query = fluentQuery(rows);
    const spaceMemberRepo = {
      getUserSpaceIdsQuery: jest.fn().mockReturnValue('readable-space-ids'),
    };
    const pagePermissionRepo = {
      readablePageListFilter: jest.fn().mockReturnValue('readable-page-filter'),
    };
    const service = new SearchService(
      { selectFrom: jest.fn().mockReturnValue(query) } as never,
      {} as never,
      {} as never,
      spaceMemberRepo as never,
      pagePermissionRepo as never,
    );

    expect(typeof (service as any).searchAttachments).toBe('function');

    await expect(
      (service as any).searchAttachments(
        { query: 'guide', limit: 10, offset: 3 },
        {
          userId: 'user-1',
          userRole: UserRole.MEMBER,
          workspaceId: 'workspace-1',
        },
      ),
    ).resolves.toEqual({
      items: [
        {
          id: 'attachment-visible',
          fileName: 'guide.pdf',
          pageId: 'page-visible',
          creatorId: 'user-1',
          createdAt: rows[0].createdAt,
          updatedAt: rows[0].updatedAt,
          rank: 0,
          highlight: '',
          space: {
            id: 'space-1',
            name: 'Engineering',
            slug: 'engineering',
            icon: null,
          },
          page: {
            id: 'page-visible',
            title: 'Setup guide',
            slugId: 'setup-guide',
          },
        },
      ],
    });
    expect(spaceMemberRepo.getUserSpaceIdsQuery).toHaveBeenCalledWith('user-1');
    expect(pagePermissionRepo.readablePageListFilter).toHaveBeenCalledWith(
      'user-1',
    );
    expect(query.where).toHaveBeenCalledWith('readable-page-filter');
    expect(query.limit).toHaveBeenCalledWith(10);
    expect(query.offset).toHaveBeenCalledWith(3);
  });

  it('lets the workspace owner search attachments in all spaces', async () => {
    const rows = [
      attachmentRow('attachment-1', 'page-1'),
      attachmentRow('attachment-2', 'page-2'),
    ];
    const query = fluentQuery(rows);
    const spaceMemberRepo = {
      getUserSpaceIdsQuery: jest.fn().mockReturnValue('readable-space-ids'),
    };
    const pagePermissionRepo = {
      readablePageListFilter: jest.fn(),
    };
    const service = new SearchService(
      { selectFrom: jest.fn().mockReturnValue(query) } as never,
      {} as never,
      {} as never,
      spaceMemberRepo as never,
      pagePermissionRepo as never,
    );

    const result = await (service as any).searchAttachments(
      { query: 'guide', limit: 10 },
      {
        userId: 'owner-1',
        userRole: UserRole.OWNER,
        workspaceId: 'workspace-1',
      },
    );

    expect(result.items.map((item: { id: string }) => item.id)).toEqual([
      'attachment-1',
      'attachment-2',
    ]);
    expect(spaceMemberRepo.getUserSpaceIdsQuery).not.toHaveBeenCalled();
    expect(pagePermissionRepo.readablePageListFilter).not.toHaveBeenCalled();
  });

  it('combines advanced filters with attachment page permissions', async () => {
    const query = fluentQuery([]);
    const service = new SearchService(
      { selectFrom: jest.fn().mockReturnValue(query) } as never,
      {} as never,
      {} as never,
      {
        getUserSpaceIdsQuery: jest.fn().mockReturnValue('readable-space-ids'),
      } as never,
      {
        readablePageListFilter: jest
          .fn()
          .mockReturnValue('readable-page-filter'),
      } as never,
    );

    await (service as any).searchAttachments(
      {
        query: 'guide',
        creatorId: 'user-1',
        modifiedFrom: '2026-07-01',
        modifiedTo: '2026-07-31',
        labelIds: ['018ff6f7-39a4-7f4c-8c0d-f31a88b94b1c'],
      },
      {
        userId: 'user-2',
        userRole: UserRole.MEMBER,
        workspaceId: 'workspace-1',
      },
    );

    expect(query.where).toHaveBeenCalledWith(
      'attachments.creatorId',
      '=',
      'user-1',
    );
    expect(query.where).toHaveBeenCalledWith(
      'attachments.updatedAt',
      '>=',
      new Date('2026-07-01'),
    );
    expect(query.where).toHaveBeenCalledWith(
      'attachments.updatedAt',
      '<',
      new Date('2026-08-01'),
    );
    expect(query.where).toHaveBeenCalledWith('readable-page-filter');
  });
});

describe('SearchService page search', () => {
  it('returns the permission-filtered total and only the requested page', async () => {
    const query = fluentQuery([]);
    query.execute
      .mockResolvedValueOnce([
        { id: 'page-1', rank: 0.9 },
        { id: 'page-hidden', rank: 0.8 },
        { id: 'page-2', rank: 0.7 },
        { id: 'page-3', rank: 0.6 },
      ])
      .mockResolvedValueOnce([
        { id: 'page-3', title: 'Third', highlight: 'c\n  d' },
        { id: 'page-2', title: 'Second', highlight: 'a\nb' },
      ]);
    const pagePermissionRepo = {
      filterAccessiblePageIds: jest
        .fn()
        .mockResolvedValue(['page-1', 'page-2', 'page-3']),
      scopedPageListFilter: jest.fn().mockReturnValue('scope-filter'),
      scopedParentPageId: jest.fn().mockReturnValue('safe-parent'),
    };
    const service = new SearchService(
      { selectFrom: jest.fn().mockReturnValue(query) } as never,
      { withSpace: jest.fn() } as never,
      {} as never,
      {
        getUserSpaceIdsQuery: jest.fn().mockReturnValue('readable-space-ids'),
      } as never,
      pagePermissionRepo as never,
    );

    const result = await service.searchPage(
      { query: 'guide', limit: 2, offset: 1 } as never,
      { userId: 'user-1', workspaceId: 'workspace-1' },
    );

    expect(query.limit).toHaveBeenCalledWith(500);
    expect(query.where).toHaveBeenCalledWith('scope-filter');
    expect(query.select).toHaveBeenCalledWith('safe-parent');
    expect(result.total).toBe(3);
    expect(result.items.map((item) => item.id)).toEqual(['page-2', 'page-3']);
    expect(result.items[0].highlight).toBe('a b');
    expect(query.where).toHaveBeenLastCalledWith('id', 'in', [
      'page-2',
      'page-3',
    ]);
  });
});

function attachmentRow(id: string, pageId: string) {
  return {
    id,
    fileName: 'guide.pdf',
    pageId,
    creatorId: 'user-1',
    createdAt: new Date('2026-07-17T00:00:00.000Z'),
    updatedAt: new Date('2026-07-17T00:00:00.000Z'),
    spaceId: 'space-1',
    spaceName: 'Engineering',
    spaceSlug: 'engineering',
    spaceIcon: null,
    pageTitle: 'Setup guide',
    pageSlugId: 'setup-guide',
  };
}

function fluentQuery(result: unknown[]) {
  const query = {
    innerJoin: jest.fn(),
    select: jest.fn(),
    where: jest.fn(),
    orderBy: jest.fn(),
    limit: jest.fn(),
    offset: jest.fn(),
    $if: jest.fn(),
    execute: jest.fn().mockResolvedValue(result),
  };

  for (const method of [
    query.innerJoin,
    query.select,
    query.where,
    query.orderBy,
    query.limit,
    query.offset,
  ]) {
    method.mockReturnValue(query);
  }
  query.$if.mockImplementation((condition, callback) =>
    condition ? callback(query) : query,
  );

  return query;
}
