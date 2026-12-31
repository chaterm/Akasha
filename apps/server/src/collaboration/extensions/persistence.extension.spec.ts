import * as Y from 'yjs';
import type { JSONContent } from '@tiptap/core';
import { Connection, Document } from '@hocuspocus/server';
import { TiptapTransformer } from '@hocuspocus/transformer';
import { getQueueToken } from '@nestjs/bullmq';
import { SELF_DECLARED_DEPS_METADATA } from '@nestjs/common/constants';
import { QueueJob, QueueName } from '../../integrations/queue/constants';
import { PersistenceExtension } from './persistence.extension';
import { tiptapExtensions } from '../collaboration.util';
import { withPageMentionActor } from '../page-mention-attribution';

describe('PersistenceExtension', () => {
  it('publishes page content updates through the knowledge text queue', () => {
    expect(
      Reflect.getMetadata(SELF_DECLARED_DEPS_METADATA, PersistenceExtension),
    ).toContainEqual({
      index: 2,
      param: getQueueToken(QueueName.KNOWLEDGE_TEXT_QUEUE),
    });
  });

  const createSubject = (storedContent: unknown) => {
    const pageRepo = {
      findById: jest.fn().mockResolvedValue({
        id: 'page-1',
        slugId: 'page-slug',
        workspaceId: 'workspace-1',
        spaceId: 'space-1',
        creatorId: 'creator-1',
        contributorIds: [],
        content: storedContent,
        createdAt: new Date(),
      }),
      updatePage: jest.fn().mockResolvedValue(undefined),
    };
    const db = {
      transaction: () => ({
        execute: (callback: (trx: unknown) => unknown) => callback({}),
      }),
    };
    const queue = { add: jest.fn().mockResolvedValue(undefined) };
    const collabHistory = {
      addContributors: jest.fn().mockResolvedValue(undefined),
    };
    const transclusionService = {
      syncPageTransclusions: jest.fn().mockResolvedValue(undefined),
      syncPageReferences: jest.fn().mockResolvedValue(undefined),
    };
    const attachmentRehome = {
      copyForeignAttachments: jest.fn().mockResolvedValue(new Map()),
      syncPageAttachments: jest.fn().mockResolvedValue(undefined),
    };
    const extension = new PersistenceExtension(
      pageRepo as any,
      db as any,
      queue as any,
      queue as any,
      queue as any,
      collabHistory as any,
      transclusionService as any,
      attachmentRehome as any,
    );

    return { extension, pageRepo, knowledgeQueue: queue, attachmentRehome };
  };

  const payload = () => ({
    documentName: 'page.page-1',
    document: Object.assign(new Y.Doc(), {
      broadcastStateless: jest.fn(),
    }),
    context: {
      user: {
        id: 'editing-user',
        name: '编辑用户',
        avatarUrl: null,
      },
    },
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('内容真正变化时清除来源最后修改者', async () => {
    const oldContent = { type: 'doc', content: [] };
    const newContent = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'edited' }] },
      ],
    };
    jest.spyOn(TiptapTransformer, 'fromYdoc').mockReturnValue(newContent);
    const { extension, pageRepo, knowledgeQueue } = createSubject(oldContent);

    await extension.onStoreDocument(payload() as any);

    expect(pageRepo.updatePage).toHaveBeenCalledWith(
      expect.objectContaining({
        lastUpdatedById: 'editing-user',
        sourceLastUpdatedByName: null,
      }),
      'page-1',
      expect.anything(),
    );
    expect(knowledgeQueue.add).toHaveBeenCalledWith(
      QueueJob.PAGE_CONTENT_UPDATED,
      { pageIds: ['page-1'], workspaceId: 'workspace-1' },
    );
  });

  it('保存页面内容时同步页面附件的历史归档状态', async () => {
    const attachmentId = '01900000-0000-7000-8000-000000000001';
    const oldContent = {
      type: 'doc',
      content: [
        {
          type: 'attachment',
          attrs: { attachmentId },
        },
      ],
    };
    const newContent = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'edited' }] },
      ],
    };
    jest.spyOn(TiptapTransformer, 'fromYdoc').mockReturnValue(newContent);
    const { extension, attachmentRehome } = createSubject(oldContent);

    await extension.onStoreDocument(payload() as any);

    expect(attachmentRehome.syncPageAttachments).toHaveBeenCalledWith(
      'page-1',
      [],
      { previous: oldContent, current: newContent },
      expect.anything(),
    );
  });

  describe('提及通知归因', () => {
    const empty = { type: 'doc', content: [] };

    function addMention(document: Y.Doc, mentionId: string, userId: string) {
      const mention = new Y.XmlElement('mention');
      mention.setAttribute('id', mentionId);
      mention.setAttribute('entityType', 'user');
      mention.setAttribute('entityId', userId);
      mention.setAttribute('creatorId', 'legacy-metadata');
      const paragraph = new Y.XmlElement('paragraph');
      paragraph.insert(0, [mention]);
      const fragment = document.getXmlFragment('default');
      fragment.insert(fragment.length, [paragraph]);
      return mention;
    }

    function authenticatedUpdate(
      document: Document,
      actorId: string,
      edit: (draft: Y.Doc) => void,
    ) {
      const socket = { readyState: 1, send: jest.fn() };
      const origin = new Connection(
        socket as any,
        {} as any,
        document,
        actorId,
        {
          user: { id: actorId },
        },
      );
      const draft = new Y.Doc();
      try {
        Y.applyUpdate(draft, Y.encodeStateAsUpdate(document));
        edit(draft);
        const update = Y.encodeStateAsUpdate(
          draft,
          Y.encodeStateVector(document),
        );
        Y.applyUpdate(document, update, origin);
      } finally {
        draft.destroy();
        document.removeConnection(origin);
      }
    }

    it('一次合并保存时分别归因，忽略节点中的作者元数据和保存上下文', async () => {
      const { extension, knowledgeQueue } = createSubject(empty);
      const document = new Document('page.page-1');
      try {
        await extension.afterLoadDocument({ document } as any);
        authenticatedUpdate(document, 'editor-a', (draft) =>
          addMention(draft, 'm-a', 'recipient-a'),
        );
        authenticatedUpdate(document, 'editor-b', (draft) =>
          addMention(draft, 'm-b', 'recipient-b'),
        );
        await extension.onStoreDocument({ ...payload(), document } as any);

        const jobs = knowledgeQueue.add.mock.calls.filter(
          ([job]) => job === QueueJob.PAGE_MENTION_NOTIFICATION,
        );
        expect(jobs).toHaveLength(1);
        expect(jobs[0][1].pageId).toBe('page-1');
        expect(jobs[0][1]).not.toHaveProperty('oldMentionedUserIds');
        expect(jobs[0][1].userMentions).toEqual(
          expect.arrayContaining([
            { actorId: 'editor-a', userId: 'recipient-a', mentionId: 'm-a' },
            { actorId: 'editor-b', userId: 'recipient-b', mentionId: 'm-b' },
          ]),
        );
        expect(jobs[0][1].userMentions).toHaveLength(2);
      } finally {
        document.destroy();
      }
    });

    it('服务端直连的授权编辑可以发通知，没有可信归因的内容不发', async () => {
      const { extension, knowledgeQueue } = createSubject(empty);
      const data = payload();
      try {
        await extension.afterLoadDocument(data as any);
        addMention(data.document, 'unattributed', 'recipient-a');
        withPageMentionActor(data.document, 'api-editor', () =>
          addMention(data.document, 'direct', 'recipient-b'),
        );
        await extension.onStoreDocument(data as any);
        expect(knowledgeQueue.add).toHaveBeenCalledWith(
          QueueJob.PAGE_MENTION_NOTIFICATION,
          expect.objectContaining({
            userMentions: [
              {
                actorId: 'api-editor',
                userId: 'recipient-b',
                mentionId: 'direct',
              },
            ],
          }),
        );
      } finally {
        data.document.destroy();
      }
    });

    it('同一页再次提及同一人只通知新增位置，修改文字不重发', async () => {
      const data = payload();
      const { extension, knowledgeQueue, pageRepo } = createSubject(empty);
      const storedPage = await pageRepo.findById();
      const save = async () => {
        await extension.onStoreDocument(data as any);
        pageRepo.findById.mockResolvedValue({
          ...storedPage,
          content: TiptapTransformer.fromYdoc(data.document, 'default'),
        });
      };
      try {
        await extension.afterLoadDocument(data as any);
        const first = withPageMentionActor(data.document, 'editor', () =>
          addMention(data.document, 'first', 'recipient'),
        );
        await save();
        withPageMentionActor(data.document, 'editor', () =>
          addMention(data.document, 'second', 'recipient'),
        );
        await save();
        withPageMentionActor(data.document, 'editor', () => {
          const text = new Y.XmlText('更新说明');
          (first.parent as Y.XmlElement).insert(1, [text]);
        });
        await save();

        const jobs = knowledgeQueue.add.mock.calls
          .filter(([job]) => job === QueueJob.PAGE_MENTION_NOTIFICATION)
          .map(([, job]) => job.userMentions);
        expect(jobs).toEqual([
          [{ actorId: 'editor', userId: 'recipient', mentionId: 'first' }],
          [{ actorId: 'editor', userId: 'recipient', mentionId: 'second' }],
        ]);
        expect(pageRepo.updatePage).toHaveBeenCalledTimes(3);
      } finally {
        data.document.destroy();
      }
    });

    it('已加载提及只改显示元数据时不重新归因或补发', async () => {
      const data = payload();
      const loaded = addMention(data.document, 'existing', 'recipient');
      const oldContent = TiptapTransformer.fromYdoc(data.document, 'default');
      const { extension, knowledgeQueue, pageRepo } = createSubject(oldContent);
      try {
        await extension.afterLoadDocument(data as any);
        withPageMentionActor(data.document, 'editor', () =>
          loaded.setAttribute('label', 'Updated label'),
        );
        await extension.onStoreDocument(data as any);
        expect(pageRepo.updatePage).toHaveBeenCalled();
        expect(knowledgeQueue.add).not.toHaveBeenCalledWith(
          QueueJob.PAGE_MENTION_NOTIFICATION,
          expect.anything(),
        );
      } finally {
        data.document.destroy();
      }
    });

    it('修改锚点和显示元数据不会改变已确认的新提及发起人', async () => {
      const { extension, knowledgeQueue } = createSubject(empty);
      const data = payload();
      try {
        await extension.afterLoadDocument(data as any);
        const mention = withPageMentionActor(data.document, 'editor-a', () =>
          addMention(data.document, 'original-id', 'recipient'),
        );
        withPageMentionActor(data.document, 'editor-b', () => {
          mention.setAttribute('id', 'new-anchor');
          mention.setAttribute('label', 'Updated label');
        });
        await extension.onStoreDocument(data as any);
        expect(knowledgeQueue.add).toHaveBeenCalledWith(
          QueueJob.PAGE_MENTION_NOTIFICATION,
          expect.objectContaining({
            userMentions: [
              {
                actorId: 'editor-a',
                userId: 'recipient',
                mentionId: 'new-anchor',
              },
            ],
          }),
        );
      } finally {
        data.document.destroy();
      }
    });

    it('改变接收人时只通知当前目标，身份来自改选接收人的更新', async () => {
      const { extension, knowledgeQueue } = createSubject(empty);
      const data = payload();
      try {
        await extension.afterLoadDocument(data as any);
        const mention = withPageMentionActor(data.document, 'editor-a', () =>
          addMention(data.document, 'existing', 'old-recipient'),
        );
        withPageMentionActor(data.document, 'editor-b', () =>
          mention.setAttribute('entityId', 'new-recipient'),
        );
        await extension.onStoreDocument(data as any);
        expect(knowledgeQueue.add).toHaveBeenCalledWith(
          QueueJob.PAGE_MENTION_NOTIFICATION,
          expect.objectContaining({
            userMentions: [
              {
                actorId: 'editor-b',
                userId: 'new-recipient',
                mentionId: 'existing',
              },
            ],
          }),
        );
      } finally {
        data.document.destroy();
      }
    });

    it('有待合并缓冲更新时不将新提及归给本次连接', async () => {
      const { extension, knowledgeQueue, pageRepo } = createSubject(empty);
      const data = payload();
      try {
        await extension.afterLoadDocument(data as any);
        // Model a document with unresolved earlier updates before this edit.
        data.document.store.pendingStructs = {
          missing: new Map(),
          update: new Uint8Array(),
        };
        withPageMentionActor(data.document, 'editor', () =>
          addMention(data.document, 'm', 'recipient'),
        );
        data.document.store.pendingStructs = null;
        await extension.onStoreDocument(data as any);
        expect(pageRepo.updatePage).toHaveBeenCalled();
        expect(knowledgeQueue.add).not.toHaveBeenCalledWith(
          QueueJob.PAGE_MENTION_NOTIFICATION,
          expect.anything(),
        );
      } finally {
        data.document.destroy();
      }
    });

    it('合并时重复的提及 ID 不生成归因含糊的通知', async () => {
      const { extension, knowledgeQueue } = createSubject(empty);
      const data = payload();
      try {
        await extension.afterLoadDocument(data as any);
        withPageMentionActor(data.document, 'editor', () => {
          addMention(data.document, 'same-id', 'recipient-a');
          addMention(data.document, 'same-id', 'recipient-b');
        });
        await extension.onStoreDocument(data as any);
        expect(knowledgeQueue.add).not.toHaveBeenCalledWith(
          QueueJob.PAGE_MENTION_NOTIFICATION,
          expect.anything(),
        );
      } finally {
        data.document.destroy();
      }
    });
  });

  it('只自动补齐缺失 ID 时不改变页面负责人', async () => {
    const oldContent = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'existing-id' },
          content: [],
        },
        { type: 'paragraph', content: [] },
      ],
    };
    const newContent = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'existing-id' },
          content: [],
        },
        {
          type: 'paragraph',
          attrs: { id: 'abcdefghijkl' },
          content: [],
        },
      ],
    };
    jest.spyOn(TiptapTransformer, 'fromYdoc').mockReturnValue(newContent);
    const { extension, pageRepo, knowledgeQueue } = createSubject(oldContent);
    const payloadData = payload();

    await extension.onStoreDocument(payloadData as any);

    expect(pageRepo.updatePage).toHaveBeenCalledTimes(1);
    expect(pageRepo.updatePage).toHaveBeenCalledWith(
      {
        content: newContent,
        textContent: expect.any(String),
        ydoc: expect.any(Buffer),
      },
      'page-1',
      expect.anything(),
      { skipUpdatedAt: true, skipEvent: true },
    );
    expect(knowledgeQueue.add).not.toHaveBeenCalled();
    expect(payloadData.document.broadcastStateless).not.toHaveBeenCalled();
  });

  it('自动补 ID 时 schema 默认属性差异不改变页面负责人', async () => {
    const oldContent = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { id: null, indent: 0, textAlign: null },
          content: [{ type: 'text', text: 'same body' }],
        },
      ],
    };
    const newContent = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'abcdefghijkl', indent: 0 },
          content: [{ type: 'text', text: 'same body' }],
        },
      ],
    };
    jest.spyOn(TiptapTransformer, 'fromYdoc').mockReturnValue(newContent);
    const { extension, pageRepo } = createSubject(oldContent);

    await extension.onStoreDocument(payload() as any);

    expect(pageRepo.updatePage).toHaveBeenCalledWith(
      {
        content: newContent,
        textContent: expect.any(String),
        ydoc: expect.any(Buffer),
      },
      'page-1',
      expect.anything(),
      { skipUpdatedAt: true, skipEvent: true },
    );
  });

  it('空页面被打开时编辑器初始化的空段落不改变页面负责人', async () => {
    const newContent = {
      type: 'doc',
      content: [{ type: 'paragraph', attrs: { id: 'abcdefghijkl' } }],
    };
    jest.spyOn(TiptapTransformer, 'fromYdoc').mockReturnValue(newContent);
    const { extension, pageRepo } = createSubject(null);

    await extension.onStoreDocument(payload() as any);

    expect(pageRepo.updatePage).toHaveBeenCalledWith(
      expect.not.objectContaining({ lastUpdatedById: expect.anything() }),
      'page-1',
      expect.anything(),
      { skipUpdatedAt: true, skipEvent: true },
    );
  });

  it('修改已有 ID 时仍按真实内容更新处理', async () => {
    const oldContent = {
      type: 'doc',
      content: [
        { type: 'paragraph', attrs: { id: 'existing-id' }, content: [] },
      ],
    };
    const newContent = {
      type: 'doc',
      content: [
        { type: 'paragraph', attrs: { id: 'changed-id' }, content: [] },
      ],
    };
    jest.spyOn(TiptapTransformer, 'fromYdoc').mockReturnValue(newContent);
    const { extension, pageRepo } = createSubject(oldContent);

    await extension.onStoreDocument(payload() as any);

    expect(pageRepo.updatePage).toHaveBeenCalledWith(
      expect.objectContaining({
        lastUpdatedById: 'editing-user',
        sourceLastUpdatedByName: null,
      }),
      'page-1',
      expect.anything(),
    );
  });

  it('页面事务失败时不发布知识更新任务', async () => {
    const oldContent = { type: 'doc', content: [] };
    const newContent = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [] }],
    };
    jest.spyOn(TiptapTransformer, 'fromYdoc').mockReturnValue(newContent);
    const { extension, pageRepo, knowledgeQueue } = createSubject(oldContent);
    pageRepo.updatePage.mockRejectedValueOnce(new Error('write failed'));

    await extension.onStoreDocument(payload() as any);

    expect(knowledgeQueue.add).not.toHaveBeenCalledWith(
      QueueJob.PAGE_CONTENT_UPDATED,
      expect.anything(),
    );
  });

  it('保存时把引用其他页面的图片复制到本页并改写 Y.Doc', async () => {
    const oldId = '01900000-0000-7000-8000-000000000001';
    const newId = '01900000-0000-7000-8000-0000000000aa';
    const document = Object.assign(
      TiptapTransformer.toYdoc(
        {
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
        'default',
        tiptapExtensions,
      ),
      { broadcastStateless: jest.fn() },
    );
    const { extension, pageRepo, attachmentRehome } = createSubject({
      type: 'doc',
      content: [],
    });
    attachmentRehome.copyForeignAttachments.mockResolvedValue(
      new Map([[oldId, newId]]),
    );

    await extension.onStoreDocument({ ...payload(), document } as any);

    expect(attachmentRehome.copyForeignAttachments).toHaveBeenCalledWith(
      [oldId],
      { pageId: 'page-1', spaceId: 'space-1', workspaceId: 'workspace-1' },
      'editing-user',
    );
    const saved = pageRepo.updatePage.mock.calls[0][0];
    expect(saved.content.content[0].attrs).toMatchObject({
      attachmentId: newId,
      src: `/api/files/${newId}/chart.png`,
    });
    const savedDoc = new Y.Doc();
    Y.applyUpdate(savedDoc, saved.ydoc);
    expect(
      (TiptapTransformer.fromYdoc(savedDoc, 'default') as any).content[0].attrs
        .attachmentId,
    ).toBe(newId);
    savedDoc.destroy();
    document.destroy();
  });

  it('附件改写失败时仍保存原内容', async () => {
    const oldId = '01900000-0000-7000-8000-000000000001';
    const document = Object.assign(
      TiptapTransformer.toYdoc(
        {
          type: 'doc',
          content: [{ type: 'image', attrs: { attachmentId: oldId } }],
        },
        'default',
        tiptapExtensions,
      ),
      { broadcastStateless: jest.fn() },
    );
    const { extension, pageRepo, attachmentRehome } = createSubject({
      type: 'doc',
      content: [],
    });
    attachmentRehome.copyForeignAttachments.mockRejectedValue(
      new Error('db down'),
    );

    await extension.onStoreDocument({ ...payload(), document } as any);

    expect(
      pageRepo.updatePage.mock.calls[0][0].content.content[0].attrs
        .attachmentId,
    ).toBe(oldId);
    document.destroy();
  });

  it('内容没有变化时不更新页面也不清除来源最后修改者', async () => {
    const content = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [] }],
    };
    jest.spyOn(TiptapTransformer, 'fromYdoc').mockReturnValue(content);
    const { extension, pageRepo } = createSubject(content);

    await extension.onStoreDocument(payload() as any);

    expect(pageRepo.updatePage).not.toHaveBeenCalled();
  });

  it('persists a full table snapshot beyond the external input limits', async () => {
    const cell = {
      type: 'tableCell',
      attrs: { colspan: 1, rowspan: 1, colwidth: [120] },
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'value' }] },
      ],
    };
    const row = { type: 'tableRow', content: Array(11).fill(cell) };
    const content = {
      type: 'doc',
      content: [{ type: 'table', content: Array(1218).fill(row) }],
    };
    jest.spyOn(TiptapTransformer, 'fromYdoc').mockReturnValue(content);
    const { extension, pageRepo } = createSubject({ type: 'doc', content: [] });
    await extension.onStoreDocument(payload() as any);
    expect(pageRepo.updatePage).toHaveBeenCalledTimes(1);
    expect(pageRepo.updatePage.mock.calls[0][0].content).toBe(content);
  });

  it('rejects new over-depth content in the Yjs persistence path', async () => {
    const oldContent = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [] }],
    };
    const nestedPanel = (content: JSONContent): JSONContent => ({
      type: 'panel',
      content: [content],
    });
    const newContent: JSONContent = {
      type: 'doc',
      content: [
        nestedPanel(
          nestedPanel(nestedPanel(nestedPanel({ type: 'paragraph' }))),
        ),
      ],
    };
    jest.spyOn(TiptapTransformer, 'fromYdoc').mockReturnValue(newContent);
    const { extension, pageRepo, knowledgeQueue } = createSubject(oldContent);

    await extension.onStoreDocument(payload() as any);

    expect(pageRepo.updatePage).not.toHaveBeenCalled();
    expect(knowledgeQueue.add).not.toHaveBeenCalledWith(
      QueueJob.PAGE_CONTENT_UPDATED,
      expect.anything(),
    );
  });

  it('rejects nested page-level blocks from the Yjs persistence path', async () => {
    const oldContent = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [] }],
    };
    const newContent = {
      type: 'doc',
      content: [{ type: 'callout', content: [{ type: 'subpages' }] }],
    };
    jest.spyOn(TiptapTransformer, 'fromYdoc').mockReturnValue(newContent);
    const { extension, pageRepo } = createSubject(oldContent);

    await extension.onStoreDocument(payload() as any);

    expect(pageRepo.updatePage).not.toHaveBeenCalled();
  });

  it('keeps legacy over-depth content editable through Yjs persistence', async () => {
    const nestedPanel = (content: JSONContent): JSONContent => ({
      type: 'panel',
      content: [content],
    });
    const legacy: JSONContent = {
      type: 'doc',
      content: [
        nestedPanel(
          nestedPanel(nestedPanel(nestedPanel({ type: 'paragraph' }))),
        ),
      ],
    };
    const updated = structuredClone(legacy);
    let paragraphNode: JSONContent = updated.content?.[0] ?? {};
    for (let index = 0; index < 4; index += 1) {
      paragraphNode = paragraphNode.content?.[0] ?? {};
    }
    paragraphNode.content = [{ type: 'text', text: 'edited' }];
    jest.spyOn(TiptapTransformer, 'fromYdoc').mockReturnValue(updated);
    const { extension, pageRepo } = createSubject(legacy);

    await extension.onStoreDocument(payload() as any);

    expect(pageRepo.updatePage).toHaveBeenCalled();
  });
});
