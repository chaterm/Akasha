import { NotFoundException } from '@nestjs/common';
import { AttachmentController } from './attachment.controller';

const fileId = '019a7c00-0000-7000-8000-000000000001';
const workspaceId = '019a7c00-0000-7000-8000-000000000002';
const pageId = '019a7c00-0000-7000-8000-000000000003';
const shareId = '019a7c00-0000-7000-8000-000000000004';

function createController(shareIds?: string[]) {
  const storage = { readStream: jest.fn() };
  const attachments = {
    findById: jest.fn().mockResolvedValue({
      workspaceId,
      pageId,
      spaceId: 'space-1',
      fileExt: '.pdf',
      fileName: 'file.pdf',
      filePath: 'file.pdf',
      mimeType: 'application/pdf',
    }),
  };
  const tokens = {
    verifyJwt: jest.fn().mockResolvedValue({
      pageId,
      workspaceId,
      attachmentId: fileId,
      shareIds,
    }),
  };
  const shares = { areActive: jest.fn().mockResolvedValue(true) };
  const controller = new AttachmentController(
    undefined,
    storage as never,
    undefined,
    undefined,
    undefined,
    attachments as never,
    undefined,
    tokens as never,
    undefined,
    undefined,
    undefined,
    undefined,
    shares as never,
  );
  const res = { header: jest.fn(), headers: jest.fn(), send: jest.fn() };

  return {
    res,
    storage,
    shares,
    getFile: () =>
      controller.getPublicFile(
        { headers: {} } as never,
        res as never,
        { id: workspaceId } as never,
        fileId,
        'file.pdf',
        'token',
      ),
  };
}

it('stops serving an attachment once the share expires, even with a valid token', async () => {
  const { getFile, shares, storage } = createController([shareId]);
  await getFile();
  shares.areActive.mockResolvedValue(false);

  await expect(getFile()).rejects.toBeInstanceOf(NotFoundException);
  expect(shares.areActive).toHaveBeenLastCalledWith([shareId], workspaceId);
  expect(storage.readStream).toHaveBeenCalledTimes(1);
});

it('prevents caches from serving limited attachments after expiry', async () => {
  const { getFile, res } = createController([shareId]);
  await getFile();
  expect(res.headers).toHaveBeenCalledWith(
    expect.objectContaining({ 'Cache-Control': 'no-store' }),
  );
});

it('keeps independent attachment tokens usable without a public share', async () => {
  const { getFile, shares, storage } = createController();
  await getFile();
  expect(shares.areActive).not.toHaveBeenCalled();
  expect(storage.readStream).toHaveBeenCalledTimes(1);
});
