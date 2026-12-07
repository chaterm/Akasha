import { Readable } from 'node:stream';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip = require('jszip');
import { FastifyRequest } from 'fastify';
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

async function request(mode?: string) {
  const zip = new JSZip();
  zip.file('space/index.html', '<html></html>');
  const file = Readable.from([await zip.generateAsync({ type: 'nodebuffer' })]);
  const field = (value: string) => ({ type: 'field', value });
  return {
    file: async () => ({
      filename: 'export.zip',
      fieldname: 'file',
      file,
      fields: {
        spaceId: field(spaceId),
        importTaskId: field(taskId),
        mode: mode && field(mode),
      },
    }),
  } as unknown as FastifyRequest;
}

function createController(denied = false) {
  const validateCanEdit = jest.fn().mockResolvedValue({});
  const controller = new BackfillCommentsController(
    {} as never,
    { createForUser: async () => ({ cannot: () => denied }) } as never,
    { validateCanEdit } as never,
    { getFileImportSizeLimit: () => '1mb' } as never,
  );
  return { controller, validateCanEdit };
}

afterEach(() => jest.clearAllMocks());

it.each([undefined, 'apply'])(
  'scopes the ZIP to the authenticated workspace and requested mode %s',
  async (mode) => {
    const { controller, validateCanEdit } = createController();
    const page = { id: 'page', spaceId, workspaceId: 'workspace-id' };
    let exportDir: string;
    jest
      .mocked(backfillComments)
      .mockImplementation(
        async (_db, dir, task, apply, space, workspaceId, checkEdit) => {
          exportDir = dir;
          await access(join(dir, 'index.html'));
          expect([task, apply, space, workspaceId]).toEqual([
            taskId,
            mode === 'apply',
            spaceId,
            'workspace-id',
          ]);
          await checkEdit(page);
          return {
            space: 'test',
            taskId,
            pages: [],
            pending: 0,
            alreadyImported: 0,
            inserted: 0,
          };
        },
      );
    const result = await controller.backfill(
      await request(mode),
      user,
      workspace,
    );
    expect(result.mode).toBe(mode ?? 'dry-run');
    expect(validateCanEdit).toHaveBeenCalledWith(page, user);
    await expect(access(exportDir)).rejects.toMatchObject({ code: 'ENOENT' });
  },
);

it('requires space management permission for historical comments', async () => {
  await expect(
    createController(true).controller.backfill(
      await request('apply'),
      user,
      workspace,
    ),
  ).rejects.toMatchObject({ status: 403 });
  expect(backfillComments).not.toHaveBeenCalled();
});

it('rejects an unknown mode before processing the archive', async () => {
  await expect(
    createController().controller.backfill(
      await request('true'),
      user,
      workspace,
    ),
  ).rejects.toMatchObject({ status: 400 });
  expect(backfillComments).not.toHaveBeenCalled();
});
