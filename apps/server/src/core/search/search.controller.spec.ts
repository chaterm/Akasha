import { SearchController } from './search.controller';

it('does not search the Typesense index for an expired public share', async () => {
  const search = { findActiveShare: jest.fn().mockResolvedValue(undefined) };
  const environment = { getSearchDriver: () => 'typesense' };
  const controller = new SearchController(
    search as never,
    undefined,
    environment as never,
    undefined,
  );
  const typesenseSearch = jest.spyOn(controller, 'searchTypesense');

  await expect(
    controller.searchShare(
      { query: 'page text', shareId: 'expired-key', spaceId: 'ignored-space' },
      { id: 'workspace-1' } as never,
    ),
  ).resolves.toEqual({ items: [], total: 0 });
  expect(search.findActiveShare).toHaveBeenCalledWith(
    'expired-key',
    'workspace-1',
  );
  expect(typesenseSearch).not.toHaveBeenCalled();
});
