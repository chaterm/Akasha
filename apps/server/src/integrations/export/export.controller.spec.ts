jest.mock('./export.service', () => ({
  ExportService: class ExportService {},
}));

import { ForbiddenException } from '@nestjs/common';
import type { User } from '@akasha/db/types/entity.types';
import { AGENT_CAPABILITY } from '../../common/decorators/agent-callable.decorator';
import { AgentCapability } from '../../common/auth/agent-capability';
import { AgentAccessService } from '../../core/page/page-access/agent-access.service';
import { ExportController } from './export.controller';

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
      }),
    };
    const pageAccessService = { validateCanView: jest.fn() };
    const exportService = {
      exportPages: jest.fn().mockRejectedValue(new Error('stop after checks')),
    };
    const controller = new ExportController(
      exportService as never,
      pageRepo as never,
      {} as never,
      pageAccessService as never,
      { log: jest.fn() } as never,
      new AgentAccessService({} as never, pageAccessService as never),
    );
    return { controller, pageAccessService, exportService };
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
});
