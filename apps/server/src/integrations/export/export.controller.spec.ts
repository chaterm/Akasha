jest.mock('./export.service', () => ({
  ExportService: class ExportService {},
}));

import { ForbiddenException } from '@nestjs/common';
import { Readable } from 'node:stream';
import { validateSync } from 'class-validator';
import type { User } from '@akasha/db/types/entity.types';
import { AGENT_CAPABILITY } from '../../common/decorators/agent-callable.decorator';
import { AgentCapability } from '../../common/auth/agent-capability';
import { AgentAccessService } from '../../core/page/page-access/agent-access.service';
import { ExportController } from './export.controller';
import {
  ExportFormat,
  ExportPageDto,
  ExportSpaceDto,
  PdfLayout,
} from './dto/export-dto';

describe('ExportController Agent space scope', () => {
  const workspace = { id: 'workspace-1' };
  const user = { id: 'user-1', workspaceId: workspace.id } as User;
  const agentAccess = {
    apiKeyId: 'agent-key-1',
    workspace,
    spaceIds: ['space-1'],
  } as never;

  function createSubject(spaceId: string) {
    const pageRepo = {
      findById: jest.fn().mockResolvedValue({
        id: 'page-1',
        spaceId,
        workspaceId: workspace.id,
        deletedAt: null,
        title: '页面示例',
      }),
    };
    const pageAccessService = { validateCanView: jest.fn() };
    const exportService = {
      exportPages: jest.fn().mockRejectedValue(new Error('stop after checks')),
    };
    const exportFiles = { store: jest.fn() };
    const controller = new ExportController(
      exportService as never,
      pageRepo as never,
      {} as never,
      pageAccessService as never,
      { log: jest.fn() } as never,
      exportFiles as never,
      new AgentAccessService({} as never, pageAccessService as never),
    );
    return { controller, pageAccessService, exportService, exportFiles };
  }

  it('declares the page read capability', () => {
    expect(
      Reflect.getMetadata(
        AGENT_CAPABILITY,
        ExportController.prototype.exportPage,
      ),
    ).toBe(AgentCapability.PAGE_READ);
  });

  it('rejects exporting a page outside the Agent key spaces', async () => {
    const { controller, pageAccessService, exportService } =
      createSubject('space-2');

    await expect(
      controller.exportPage(
        { pageId: 'page-1', format: 'markdown' } as never,
        user,
        {} as never,
        agentAccess,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(pageAccessService.validateCanView).not.toHaveBeenCalled();
    expect(exportService.exportPages).not.toHaveBeenCalled();
  });

  it('checks user access and exports pages inside the Agent key spaces', async () => {
    const { controller, pageAccessService, exportService } =
      createSubject('space-1');

    await expect(
      controller.exportPage(
        { pageId: 'page-1', format: 'markdown' } as never,
        user,
        {} as never,
        agentAccess,
      ),
    ).rejects.toThrow('stop after checks');
    expect(pageAccessService.validateCanView).toHaveBeenCalled();
    expect(exportService.exportPages).toHaveBeenCalled();
  });

  it('sends a PDF as a named download after checking page access', async () => {
    const { controller, pageAccessService, exportService, exportFiles } =
      createSubject('space-1');
    const pdf = Buffer.from('%PDF-1.7');
    const stream = Readable.from([pdf]);
    exportService.exportPages.mockResolvedValue({ type: 'file', content: pdf });
    exportFiles.store.mockResolvedValue(stream);
    const response = { headers: jest.fn(), send: jest.fn() };

    await controller.exportPage(
      {
        pageId: 'page-1',
        format: ExportFormat.PDF,
        pdfLayout: PdfLayout.Continuous,
      },
      user,
      response as never,
      agentAccess,
    );

    expect(pageAccessService.validateCanView).toHaveBeenCalled();
    expect(exportService.exportPages).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'page-1', title: '页面示例' }),
      ExportFormat.PDF,
      undefined,
      undefined,
      user.id,
      ['space-1'],
      PdfLayout.Continuous,
    );
    expect(response.headers).toHaveBeenCalledWith({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${encodeURIComponent('页面示例.pdf')}"`,
    });
    expect(exportFiles.store).toHaveBeenCalledWith(pdf);
    expect(response.send).toHaveBeenCalledWith(stream);
  });
});

describe('PDF export validation', () => {
  it('accepts PDF for page exports and rejects it for space exports', () => {
    const page = Object.assign(new ExportPageDto(), {
      pageId: 'page-1',
      format: ExportFormat.PDF,
    });
    const space = Object.assign(new ExportSpaceDto(), {
      spaceId: 'space-1',
      format: ExportFormat.PDF,
    });

    expect(validateSync(page)).toEqual([]);
    expect(validateSync(space)).toMatchObject([{ property: 'format' }]);
  });

  it('accepts continuous pages and rejects unknown PDF layouts', () => {
    const page = Object.assign(new ExportPageDto(), {
      pageId: 'page-1',
      format: ExportFormat.PDF,
      pdfLayout: PdfLayout.Continuous,
    });

    expect(validateSync(page)).toEqual([]);
    Object.assign(page, { pdfLayout: 'unknown' });
    expect(validateSync(page)).toMatchObject([{ property: 'pdfLayout' }]);
  });

  it('accepts Word for a page export and rejects it for a space export', () => {
    const page = Object.assign(new ExportPageDto(), {
      pageId: 'page-1',
      format: ExportFormat.Word,
    });
    const space = Object.assign(new ExportSpaceDto(), {
      spaceId: 'space-1',
      format: ExportFormat.Word,
    });

    expect(validateSync(page)).toEqual([]);
    expect(validateSync(space)).toMatchObject([{ property: 'format' }]);
  });
});
