jest.mock('../../../collaboration/collaboration.gateway', () => ({
  CollaborationGateway: class CollaborationGateway {},
}));

import { PageService } from './page.service';
import {
  jsonToNode,
  jsonToText,
} from '../../../collaboration/collaboration.util';
import { TiptapTransformer } from '@hocuspocus/transformer';
import * as Y from 'yjs';
import { WEEKLY_REPORT_DRAFT_TEXT } from '../../weekly-report/weekly-report-draft';
import { QueueJob } from '../../../integrations/queue/constants';
import { EventName } from '../../../common/events/event.contants';

describe('PageService', () => {
  it.each(['commit', 'rollback'])(
    'batches detached pages and publishes the move according to the transaction outcome (%s)',
    async (outcome) => {
      const root = { id: 'root', workspaceId: 'workspace', spaceId: 'source' };
      const pages = [
        { ...root, parentPageId: null },
        { id: 'child', parentPageId: root.id },
        { id: 'restricted-first', parentPageId: root.id },
        { id: 'restricted-second', parentPageId: 'child' },
        { id: 'nested', parentPageId: 'restricted-second' },
      ];
      const pageRepo = {
        getPageAndDescendants: jest.fn().mockResolvedValue(pages),
        detachPagesToSpaceRoot: jest
          .fn()
          .mockResolvedValue(['restricted-first', 'restricted-second']),
        updatePage: jest.fn().mockResolvedValue({ numUpdatedRows: 1n }),
        movePagesToSpace: jest.fn().mockResolvedValue(['child']),
      };
      const pagePermissionRepo = {
        filterAccessiblePageIds: jest
          .fn()
          .mockResolvedValue([root.id, 'child', 'nested']),
      };
      const query = {
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        executeTakeFirst: jest.fn().mockResolvedValue({ position: 'a0' }),
        set: jest.fn().mockReturnThis(),
        execute: jest.fn(),
      };
      const trx = {
        selectFrom: jest.fn().mockReturnValue(query),
        updateTable: jest.fn().mockReturnValue(query),
        deleteFrom: jest.fn().mockReturnValue(query),
      };
      const eventEmitter = { emit: jest.fn(), emitAsync: jest.fn() };
      const db = {
        transaction: () => ({
          execute: async (callback) => {
            const result = await callback(trx);
            expect(eventEmitter.emit).not.toHaveBeenCalled();
            expect(eventEmitter.emitAsync).not.toHaveBeenCalled();
            if (outcome === 'rollback') throw new Error('commit failed');
            return result;
          },
        }),
      };
      const service = new PageService(
        pageRepo as never,
        pagePermissionRepo as never,
        { updateAttachmentsByPageId: jest.fn() } as never,
        db as never,
        {} as never,
        {} as never,
        {} as never,
        eventEmitter as never,
        {} as never,
        { movePageWatchersToSpace: jest.fn() } as never,
        {} as never,
        {} as never,
        {} as never,
      );

      const move = service.movePageToSpace(root as never, 'target', 'actor');
      if (outcome === 'rollback') {
        await expect(move).rejects.toThrow('commit failed');
        expect(eventEmitter.emit).not.toHaveBeenCalled();
        return;
      }

      await expect(move).resolves.toEqual({ childPageIds: ['child'] });
      expect(trx.selectFrom).toHaveBeenCalledTimes(2);
      expect(pageRepo.detachPagesToSpaceRoot).toHaveBeenCalledTimes(1);
      const [detachment, transaction] =
        pageRepo.detachPagesToSpaceRoot.mock.calls[0];
      expect(transaction).toBe(trx);
      expect(detachment).toMatchObject({
        spaceId: 'source',
        pageIds: ['restricted-first', 'restricted-second'],
      });
      expect(detachment.positions).toHaveLength(2);
      expect(detachment.positions[0] > 'a0').toBe(true);
      expect(detachment.positions[1] > detachment.positions[0]).toBe(true);
      expect(pageRepo.movePagesToSpace).toHaveBeenCalledWith(
        ['child'],
        'target',
        trx,
      );
      expect(eventEmitter.emitAsync).toHaveBeenCalledWith(
        'space.access-changed',
        {
          spaceId: 'source',
          pageIds: ['restricted-first', 'restricted-second', 'root', 'child'],
        },
      );
      expect(eventEmitter.emit).toHaveBeenCalledTimes(1);
      expect(eventEmitter.emit).toHaveBeenCalledWith(EventName.PAGE_UPDATED, {
        pageIds: ['restricted-first', 'restricted-second', 'root', 'child'],
        workspaceId: 'workspace',
        skipKnowledgeCompile: false,
      });
    },
  );

  it('strictly validates the second-step JSON and leaves compilation to the content commit', async () => {
    const pending = {
      id: 'page-1',
      spaceId: 'space-1',
      workspaceId: 'workspace-1',
      contributorIds: [],
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: WEEKLY_REPORT_DRAFT_TEXT }],
          },
        ],
      },
    } as any;
    const pageRepo = {
      updatePage: jest.fn(),
      findById: jest.fn().mockResolvedValue(pending),
    };
    const queue = { add: jest.fn().mockResolvedValue(undefined) };
    const gateway = { handleYjsEvent: jest.fn().mockResolvedValue(undefined) };
    const service = new PageService(
      pageRepo as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      queue as any,
      {} as any,
      gateway as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    const dto = {
      pageId: pending.id,
      operation: 'replace' as const,
      format: 'json' as const,
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'Finished report' }],
          },
        ],
      },
    };
    await service.update(pending, dto, { id: 'writer' } as any);
    expect(pageRepo.updatePage).not.toHaveBeenCalled();
    expect(gateway.handleYjsEvent).toHaveBeenCalledWith(
      'updatePageContent',
      'page.page-1',
      expect.objectContaining({
        operation: 'replace',
        prosemirrorJson: jsonToNode(dto.content).toJSON(),
      }),
    );
    pageRepo.updatePage.mockClear();
    gateway.handleYjsEvent.mockClear();
    await expect(
      service.update(
        pending,
        { ...dto, content: { type: 'doc', content: [{ type: 'invented' }] } },
        { id: 'writer' } as any,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'INVALID_CONTENT' }),
    });
    expect(pageRepo.updatePage).not.toHaveBeenCalled();
    expect(gateway.handleYjsEvent).not.toHaveBeenCalled();
    await expect(
      service.update({ ...pending, isLocked: true }, dto, {
        id: 'writer',
      } as any),
    ).rejects.toMatchObject({ status: 403 });
    expect(pageRepo.updatePage).not.toHaveBeenCalled();
    await expect(
      service.update({ ...pending, deletedAt: new Date() }, dto, {
        id: 'writer',
      } as any),
    ).rejects.toMatchObject({ status: 404 });
    expect(pageRepo.updatePage).not.toHaveBeenCalled();
    expect(gateway.handleYjsEvent).not.toHaveBeenCalled();
  });
  function createSubject() {
    const pageRepo = {
      insertPage: jest.fn(async (page) => page),
      findById: jest.fn(),
    };
    const generalQueue = { add: jest.fn().mockResolvedValue(undefined) };
    const attachmentRehome = {
      copyForeignAttachments: jest.fn().mockResolvedValue(new Map()),
    };
    const service = new PageService(
      pageRepo as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      generalQueue as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      attachmentRehome as any,
      {} as any,
    );
    jest.spyOn(service, 'nextPagePosition').mockResolvedValue('a0');
    return { service, pageRepo, generalQueue, attachmentRehome };
  }

  it('创建页面时把引用其他页面的图片复制到新页面名下', async () => {
    const { service, pageRepo, attachmentRehome } = createSubject();
    const oldId = '01900000-0000-7000-8000-000000000001';
    const newId = '01900000-0000-7000-8000-0000000000aa';
    attachmentRehome.copyForeignAttachments.mockResolvedValue(
      new Map([[oldId, newId]]),
    );
    const trx = {} as any;

    await service.create(
      'user-1',
      'workspace-1',
      {
        spaceId: 'space-1',
        content: {
          type: 'doc',
          content: [
            {
              type: 'image',
              attrs: {
                attachmentId: oldId,
                src: `/api/files/${oldId}/chart.png`,
              },
            },
          ],
        },
        format: 'json',
      },
      { trx, deferCreatedEffects: true },
    );

    const saved = pageRepo.insertPage.mock.calls[0][0] as any;
    expect(attachmentRehome.copyForeignAttachments).toHaveBeenCalledWith(
      [oldId],
      { pageId: saved.id, spaceId: 'space-1', workspaceId: 'workspace-1' },
      'user-1',
      trx,
    );
    expect(saved.content.content[0].attrs).toMatchObject({
      attachmentId: newId,
      src: `/api/files/${newId}/chart.png`,
    });
    const ydoc = new Y.Doc();
    try {
      Y.applyUpdate(ydoc, saved.ydoc);
      expect(
        (TiptapTransformer.fromYdoc(ydoc, 'default') as any).content[0].attrs
          .attachmentId,
      ).toBe(newId);
    } finally {
      ydoc.destroy();
    }
  });

  it('内容没有附件时不调用附件复制', async () => {
    const { service, attachmentRehome } = createSubject();
    await service.create('user-1', 'workspace-1', {
      spaceId: 'space-1',
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
      format: 'json',
    });
    expect(attachmentRehome.copyForeignAttachments).not.toHaveBeenCalled();
  });

  it('creation stores one normalized source for JSON, text and Y.Doc without mutating input', async () => {
    const { service, pageRepo } = createSubject();
    const raw = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { unsupported: 'discard' },
          content: [{ type: 'text', text: 'hello' }],
        },
      ],
    };
    const snapshot = structuredClone(raw);
    await service.create('user-1', 'workspace-1', {
      spaceId: 'space-1',
      content: raw,
      format: 'json',
    });
    const saved = pageRepo.insertPage.mock.calls[0][0] as any;
    expect(raw).toEqual(snapshot);
    expect(saved.content).toEqual(jsonToNode(raw).toJSON());
    expect(saved.content.content[0].attrs).not.toHaveProperty('unsupported');
    expect(saved.textContent).toBe(jsonToText(saved.content));
    const ydoc = new Y.Doc();
    try {
      Y.applyUpdate(ydoc, saved.ydoc);
      expect(
        jsonToNode(TiptapTransformer.fromYdoc(ydoc, 'default')).toJSON(),
      ).toEqual(saved.content);
    } finally {
      ydoc.destroy();
    }
  });

  it('transactional creation passes the transaction and suppresses precommit effects', async () => {
    const { service, pageRepo, generalQueue } = createSubject();
    const trx = {} as any;
    await service.create(
      'user-1',
      'workspace-1',
      {
        spaceId: 'space-1',
        content: { type: 'doc', content: [{ type: 'paragraph' }] },
        format: 'json',
      },
      { trx, deferCreatedEffects: true },
    );
    expect(pageRepo.insertPage).toHaveBeenCalledWith(expect.anything(), trx, {
      deferCreatedEvent: true,
    });
    expect(service.nextPagePosition).toHaveBeenCalledWith(
      'space-1',
      undefined,
      trx,
    );
    expect(generalQueue.add).not.toHaveBeenCalled();
  });

  const createUpdateSubject = () => {
    const pageRepo = {
      updatePage: jest.fn().mockResolvedValue(undefined),
      findById: jest.fn().mockResolvedValue({ id: 'page-1' }),
    };
    const generalQueue = { add: jest.fn().mockResolvedValue(undefined) };
    const gateway = { handleYjsEvent: jest.fn().mockResolvedValue(undefined) };
    const service = new PageService(
      pageRepo as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      generalQueue as any,
      {} as any,
      gateway as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    return { service, pageRepo, generalQueue, gateway };
  };

  it('相同标题的更新不写页面元数据', async () => {
    const { service, pageRepo, generalQueue, gateway } = createUpdateSubject();
    const page = {
      id: 'page-1',
      spaceId: 'space-1',
      workspaceId: 'workspace-1',
      title: 'Same title',
      contributorIds: [],
    } as any;

    await service.update(page, { pageId: 'page-1', title: 'Same title' }, {
      id: 'editing-user',
    } as any);

    expect(pageRepo.updatePage).not.toHaveBeenCalled();
    expect(gateway.handleYjsEvent).not.toHaveBeenCalled();
    expect(generalQueue.add).not.toHaveBeenCalled();
  });

  it('相同正文的 replace 更新不写页面元数据', async () => {
    const { service, pageRepo, generalQueue, gateway } = createUpdateSubject();
    const content = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'abcdefghijkl' },
          content: [{ type: 'text', text: 'same' }],
        },
      ],
    };
    const storedContent = jsonToNode(content).toJSON();
    const page = {
      id: 'page-1',
      spaceId: 'space-1',
      workspaceId: 'workspace-1',
      title: 'Same title',
      content: storedContent,
      contributorIds: [],
    } as any;

    await service.update(
      page,
      {
        pageId: 'page-1',
        content,
        operation: 'replace',
        format: 'json',
      },
      { id: 'editing-user' } as any,
    );

    expect(pageRepo.updatePage).not.toHaveBeenCalled();
    expect(gateway.handleYjsEvent).not.toHaveBeenCalled();
    expect(generalQueue.add).not.toHaveBeenCalled();
  });

  it('存储正文包含 schema 默认属性时，相同正文 replace 不写页面元数据', async () => {
    const { service, pageRepo, generalQueue, gateway } = createUpdateSubject();
    const page = {
      id: 'page-1',
      spaceId: 'space-1',
      workspaceId: 'workspace-1',
      title: 'Same title',
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            attrs: {
              id: 'abcdefghijkl',
              indent: 0,
              textAlign: null,
            },
            content: [{ type: 'text', text: 'same' }],
          },
        ],
      },
      contributorIds: [],
    } as any;

    await service.update(
      page,
      {
        pageId: 'page-1',
        content: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              attrs: { id: 'abcdefghijkl' },
              content: [{ type: 'text', text: 'same' }],
            },
          ],
        },
        operation: 'replace',
        format: 'json',
      },
      { id: 'editing-user' } as any,
    );

    expect(pageRepo.updatePage).not.toHaveBeenCalled();
    expect(gateway.handleYjsEvent).not.toHaveBeenCalled();
    expect(generalQueue.add).not.toHaveBeenCalled();
  });

  it('旧正文仅需要补齐 ID 时不触发内容更新', async () => {
    const { service, pageRepo, generalQueue, gateway } = createUpdateSubject();
    const content = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'same' }],
        },
      ],
    };
    const page = {
      id: 'page-1',
      spaceId: 'space-1',
      workspaceId: 'workspace-1',
      title: 'Same title',
      content: jsonToNode(content).toJSON(),
      contributorIds: [],
    } as any;

    await service.update(
      page,
      {
        pageId: 'page-1',
        content,
        operation: 'replace',
        format: 'json',
      },
      { id: 'editing-user' } as any,
    );

    expect(pageRepo.updatePage).not.toHaveBeenCalled();
    expect(gateway.handleYjsEvent).not.toHaveBeenCalled();
    expect(generalQueue.add).not.toHaveBeenCalled();
  });

  it('markdown 相同正文 replace 时不因重新生成 ID 而触发内容更新', async () => {
    const { service, pageRepo, generalQueue, gateway } = createUpdateSubject();
    const page = {
      id: 'page-1',
      spaceId: 'space-1',
      workspaceId: 'workspace-1',
      title: 'Same title',
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            attrs: { id: 'existing-id' },
            content: [{ type: 'text', text: 'same' }],
          },
        ],
      },
      contributorIds: [],
    } as any;

    await service.update(
      page,
      {
        pageId: 'page-1',
        content: 'same',
        operation: 'replace',
        format: 'markdown',
      },
      { id: 'editing-user' } as any,
    );

    expect(pageRepo.updatePage).not.toHaveBeenCalled();
    expect(gateway.handleYjsEvent).not.toHaveBeenCalled();
    expect(generalQueue.add).not.toHaveBeenCalled();
  });

  it('实际正文更新交给协作持久化并添加 watcher', async () => {
    const { service, pageRepo, generalQueue, gateway } = createUpdateSubject();
    const page = {
      id: 'page-1',
      spaceId: 'space-1',
      workspaceId: 'workspace-1',
      title: 'Same title',
      content: { type: 'doc', content: [] },
      contributorIds: [],
    } as any;
    const content = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [] }],
    };

    await service.update(
      page,
      {
        pageId: 'page-1',
        content,
        operation: 'replace',
        format: 'json',
      },
      { id: 'editing-user' } as any,
    );

    expect(pageRepo.updatePage).not.toHaveBeenCalled();
    expect(gateway.handleYjsEvent).toHaveBeenCalledWith(
      'updatePageContent',
      'page.page-1',
      expect.objectContaining({ operation: 'replace' }),
    );
    expect(generalQueue.add).toHaveBeenCalledWith(
      QueueJob.ADD_PAGE_WATCHERS,
      expect.objectContaining({ userIds: ['editing-user'] }),
    );
  });

  it('正常更新页面时清除来源最后修改者并记录真实用户', async () => {
    const pageRepo = {
      updatePage: jest.fn().mockResolvedValue(undefined),
      findById: jest.fn().mockResolvedValue({ id: 'page-1' }),
    };
    const generalQueue = { add: jest.fn().mockResolvedValue(undefined) };
    const service = new PageService(
      pageRepo as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      generalQueue as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await service.update(
      {
        id: 'page-1',
        spaceId: 'space-1',
        workspaceId: 'workspace-1',
        contributorIds: [],
      } as any,
      { pageId: 'page-1', title: '新标题' },
      { id: 'editing-user' } as any,
    );

    expect(pageRepo.updatePage).toHaveBeenCalledWith(
      expect.objectContaining({
        lastUpdatedById: 'editing-user',
        sourceLastUpdatedByName: null,
      }),
      'page-1',
    );
  });

  describe('movePage', () => {
    const movedPage = {
      id: 'moved',
      spaceId: 'space-1',
      parentPageId: null,
    } as any;

    const setup = (isSelfOrAncestor: boolean) => {
      const pageRepo = {
        updatePage: jest.fn(),
        findById: jest.fn().mockImplementation(async (id: string) => ({
          id,
          spaceId: 'space-1',
          deletedAt: null,
        })),
        isSelfOrAncestor: jest.fn().mockResolvedValue(isSelfOrAncestor),
      };
      const service = new PageService(
        pageRepo as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        { emitAsync: jest.fn() } as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );
      return { pageRepo, service };
    };

    it.each([
      ['itself', 'moved'],
      ['its descendant', 'grandchild'],
    ])('rejects moving a page under %s', async (_, parentPageId) => {
      const { pageRepo, service } = setup(true);
      await expect(
        service.movePage(
          { pageId: 'moved', parentPageId, position: 'a0000' },
          movedPage,
        ),
      ).rejects.toThrow('Cannot move a page into itself or its descendants');
      expect(pageRepo.isSelfOrAncestor).toHaveBeenCalledWith(
        parentPageId,
        'moved',
      );
      expect(pageRepo.updatePage).not.toHaveBeenCalled();
    });

    it('moves a page under an unrelated parent', async () => {
      const { pageRepo, service } = setup(false);
      await service.movePage(
        { pageId: 'moved', parentPageId: 'other', position: 'a0000' },
        movedPage,
      );
      expect(pageRepo.updatePage).toHaveBeenCalledWith(
        { position: 'a0000', parentPageId: 'other' },
        'moved',
      );
    });
  });
});
