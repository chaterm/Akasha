import { TokenService } from './token.service';

it('links public share attachments to their share records', async () => {
  const jwt = { sign: jest.fn() };
  const service = new TokenService(jwt as never, undefined);
  const attachment = {
    attachmentId: 'file-1',
    pageId: 'page-1',
    workspaceId: 'workspace-1',
  };
  const shareIds = ['share-1', 'share-2'];

  await service.generateAttachmentToken({ ...attachment, shareIds });
  await service.generateAttachmentToken(attachment);

  expect(jwt.sign).toHaveBeenNthCalledWith(
    1,
    {
      ...attachment,
      type: 'attachment',
      shareIds,
    },
    { expiresIn: '1h' },
  );
  expect(jwt.sign).toHaveBeenNthCalledWith(
    2,
    {
      ...attachment,
      type: 'attachment',
    },
    { expiresIn: '1h' },
  );
});
