import { NotFoundException } from '@nestjs/common';
import { AttachmentController } from './attachment.controller';

const pageId = '0b6f8a3e-5c1d-4e2a-9f47-1a2b3c4d5e01';
const user = { id: 'user-1', workspaceId: 'ws-1' } as any;
const workspace = { id: 'ws-1', hostname: 'acme' } as any;

function subject(page: Record<string, any> | null = null) {
  const controller = Object.create(
    AttachmentController.prototype,
  ) as AttachmentController;
  const pageAccessService = {
    validateCanEdit: jest.fn().mockResolvedValue({ hasRestriction: false }),
  };
  const agentAccessService = {
    assertPageWritable: jest.fn().mockResolvedValue({ hasRestriction: false }),
  };
  const attachmentService = {
    uploadFile: jest.fn().mockResolvedValue({
      id: 'att-1',
      fileName: 'report.pdf',
      mimeType: 'application/pdf',
      fileSize: 11,
    }),
  };
  Object.assign(controller, {
    logger: { error: jest.fn(), warn: jest.fn() },
    pageRepo: {
      findById: jest
        .fn()
        .mockResolvedValue(
          page ?? { id: pageId, workspaceId: 'ws-1', spaceId: 'sp-1' },
        ),
    },
    pageAccessService,
    agentAccessService,
    attachmentService,
    environmentService: {
      getFileUploadSizeLimit: jest.fn().mockReturnValue('200mb'),
    },
    domainService: { getUrl: jest.fn().mockReturnValue('https://acme.test') },
    auditService: { log: jest.fn() },
  });
  return {
    controller,
    pageAccessService,
    agentAccessService,
    attachmentService,
  };
}

function request() {
  return {
    file: jest.fn().mockResolvedValue({
      filename: 'report.pdf',
      fields: { pageId: { value: pageId } },
    }),
  } as any;
}

const reply = () => ({ send: jest.fn((value) => value) }) as any;

describe('AttachmentController.getFile', () => {
  it.each([
    ['.pdf', 'inline'],
    ['.xlsx', 'attachment'],
  ])('uses the new %s name even through an old URL', async (ext, mode) => {
    const { controller } = subject();
    const id = '01900000-0000-7000-8000-000000000001';
    const fileName = `预算 #2${ext}`;
    const filePath = `ws-1/files/${id}/old${ext}`;
    const readStream = jest.fn().mockResolvedValue('data');
    Object.assign(controller, {
      pageAccessService: { validateCanView: jest.fn() },
      storageService: { readStream },
      attachmentRepo: {
        findById: jest.fn().mockResolvedValue({
          id,
          pageId,
          spaceId: 'sp-1',
          workspaceId: workspace.id,
          fileExt: ext,
          fileName,
          filePath,
        }),
      },
    });
    const res = { ...reply(), header: jest.fn(), headers: jest.fn() };
    await controller.getFile(
      { headers: {} } as any,
      res,
      user,
      workspace,
      id,
      `old${ext}`,
    );
    expect(readStream).toHaveBeenCalledWith(filePath);
    expect(res.header).toHaveBeenCalledWith(
      'Content-Disposition',
      expect.stringContaining(
        `${mode}; filename="${encodeURIComponent(fileName)}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      ),
    );
  });
});

describe('AttachmentController.uploadFile', () => {
  it('validates page edit permission without an agent key', async () => {
    const { controller, pageAccessService, agentAccessService } = subject();

    await controller.uploadFile(request(), reply(), user, workspace);

    expect(pageAccessService.validateCanEdit).toHaveBeenCalledWith(
      expect.objectContaining({ id: pageId }),
      user,
    );
    expect(agentAccessService.assertPageWritable).not.toHaveBeenCalled();
  });

  it('narrows the write to the key scope when one is attached', async () => {
    const { controller, pageAccessService, agentAccessService } = subject();
    const agentAccess = { apiKeyId: 'key-1', spaceIds: ['sp-1'] } as any;

    await controller.uploadFile(
      request(),
      reply(),
      user,
      workspace,
      agentAccess,
    );

    expect(agentAccessService.assertPageWritable).toHaveBeenCalledWith(
      agentAccess,
      expect.objectContaining({ id: pageId }),
      user,
    );
    expect(pageAccessService.validateCanEdit).not.toHaveBeenCalled();
  });

  it('rejects a page that belongs to another workspace', async () => {
    const { controller, attachmentService } = subject({
      id: pageId,
      workspaceId: 'ws-other',
      spaceId: 'sp-1',
    });

    await expect(
      controller.uploadFile(request(), reply(), user, workspace),
    ).rejects.toThrow(NotFoundException);
    expect(attachmentService.uploadFile).not.toHaveBeenCalled();
  });
});
