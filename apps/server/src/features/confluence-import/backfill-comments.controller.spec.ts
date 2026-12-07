import { BackfillCommentsController } from './backfill-comments.controller';
import { backfillComments } from './backfill-comments';

jest.mock('./backfill-comments', () => ({
  ...jest.requireActual('./backfill-comments'),
  backfillComments: jest.fn(),
}));

const spaceId = '98497fe2-bd15-4737-8423-72cd92186309';
const taskId = '166627ad-77a1-480b-a316-905acfd47bbd';
const user = { id: 'operator' } as never;
const workspace = { id: 'workspace-id' } as never;
const comments = [
  {
    pageId: '619610127',
    sourceId: '623083750',
    parentSourceId: null,
    authorKey: 'user-key',
    authorUsername: 'user',
    authorName: 'User',
    authorEmail: 'user@example.com',
    createdAt: '2026-01-01T00:00:00+08:00',
    updatedAt: null,
    bodyHtml: '<p>正文</p>',
    type: 'page',
    selection: null,
    markerRef: null,
    resolved: false,
  },
];

function createController(denied = false) {
  const validateCanEdit = jest.fn().mockResolvedValue({});
  const controller = new BackfillCommentsController(
    {} as never,
    { createForUser: async () => ({ cannot: () => denied }) } as never,
    { validateCanEdit } as never,
  );
  return { controller, validateCanEdit };
}

afterEach(() => jest.clearAllMocks());

it.each([undefined, 'apply'])(
  'passes structured comments to the service (%s)',
  async (mode) => {
    const { controller } = createController();
    jest.mocked(backfillComments).mockResolvedValue({
      space: 'test',
      taskId,
      pages: [],
      pending: 0,
      alreadyImported: 0,
      inserted: 0,
      highlighted: 0,
      unanchored: 0,
    });
    const result = await controller.backfill(
      { spaceId, importTaskId: taskId, mode, comments },
      user,
      workspace,
    );
    expect(result.mode).toBe(mode ?? 'dry-run');
    expect(backfillComments).toHaveBeenCalledWith(
      expect.anything(),
      taskId,
      mode === 'apply',
      spaceId,
      'workspace-id',
      comments,
      expect.any(Function),
    );
  },
);

it('requires space management permission', async () => {
  await expect(
    createController(true).controller.backfill(
      { spaceId, importTaskId: taskId, mode: 'apply', comments },
      user,
      workspace,
    ),
  ).rejects.toMatchObject({ status: 403 });
  expect(backfillComments).not.toHaveBeenCalled();
});
