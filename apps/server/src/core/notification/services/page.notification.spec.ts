import { toPlainText } from 'react-email';
import { renderToStaticMarkup } from 'react-dom/server';
import { IPageMentionNotificationJob } from '../../../integrations/queue/constants/queue.interface';
import { NotificationType } from '../notification.constants';
import { PageNotificationService } from './page.notification';

const scope = {
  pageId: 'page',
  spaceId: 'space',
  workspaceId: 'workspace',
};

function createSubject(content: unknown = null) {
  const rows = {
    users: { id: 'authenticated-editor', name: 'Editor' },
    pages: { id: 'page', title: 'Draft', slugId: 'draft', content },
    spaces: { id: 'space', slug: 'space', name: 'Space' },
  };
  const db = {
    selectFrom: jest.fn((table: keyof typeof rows) => ({
      select: () => ({
        where: () => ({ executeTakeFirst: async () => rows[table] }),
      }),
    })),
  };
  const notificationService = {
    create: jest.fn().mockResolvedValue({ id: 'notification' }),
    queueEmail: jest.fn().mockResolvedValue(undefined),
  };
  const spaceMemberRepo = {
    getUserIdsWithSpaceAccess: jest.fn(async (ids: string[]) => ids),
  };
  const pagePermissionRepo = {
    getUserIdsWithPageAccess: jest.fn(async (_pageId: string, ids: string[]) =>
      ids.filter((id) => id !== 'no-access'),
    ),
  };
  const service = new PageNotificationService(
    db as any,
    notificationService as any,
    null,
    spaceMemberRepo as any,
    pagePermissionRepo as any,
    null,
    null,
    null,
  );
  return { service, db, notificationService, spaceMemberRepo };
}

const mention = (id: string, label: string, entityId = id) => ({
  type: 'mention',
  attrs: { id, entityType: 'user', entityId, label },
});
const text = (value: string) => ({ type: 'text', text: value });
const paragraph = (...content: unknown[]) => ({ type: 'paragraph', content });

async function sendMentions(content: unknown[], ids: string[]) {
  const { service, notificationService } = createSubject({
    type: 'doc',
    content,
  });
  await service.processPageMention(
    {
      ...scope,
      userMentions: ids.map((userId) => ({
        userId,
        mentionId: userId,
        actorId: 'authenticated-editor',
      })),
    },
    'https://example.test',
  );
  return notificationService.queueEmail.mock.calls.map((call) => call[3]);
}

it('renders the matching item with rich text, safe HTML and a readable plain-text alternative', async () => {
  const [first, second] = await sendMentions(
    [
      {
        type: 'taskList',
        content: [
          {
            type: 'taskItem',
            attrs: { checked: false },
            content: [
              paragraph(
                mention('first', '小明'),
                text(' 请在'),
                { ...text('周五'), marks: [{ type: 'bold' }] },
                text('前确认。'),
                { type: 'hardBreak' },
                { ...text('v1.2'), marks: [{ type: 'code' }] },
                {
                  ...text(' <script>'),
                  marks: [
                    {
                      type: 'link',
                      attrs: { href: 'https://private.test/token' },
                    },
                  ],
                },
              ),
            ],
          },
        ],
      },
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              {
                type: 'tableCell',
                content: [
                  paragraph(mention('second', '小李'), text(' 核对预算')),
                ],
              },
              { type: 'tableCell', content: [paragraph(text('相邻单元格'))] },
            ],
          },
        ],
      },
    ],
    ['first', 'second'],
  );
  const html = renderToStaticMarkup(first);
  expect(html).toContain('background-color:#dceaff');
  expect(html).toContain('font-weight:700');
  expect(html).toContain('monospace');
  expect(html).toContain('<br');
  expect(html).toContain('&lt;script&gt;');
  expect(html).not.toMatch(/<script>|private\.test|核对预算|相邻单元格/);
  const plain = toPlainText(html);
  expect(plain).toContain('☐ @小明 请在周五前确认。\nv1.2');
  expect(plain.match(/@小明/g)).toHaveLength(1);
  expect(plain).toContain('https://example.test/s/space/p/draft');
  const secondHtml = renderToStaticMarkup(second);
  expect(secondHtml).toContain('核对预算');
  expect(secondHtml).not.toMatch(/小明|周五|相邻单元格/);
});

it('centers a long excerpt on the mention without cutting Unicode characters', async () => {
  const [email] = await sendMentions(
    [
      paragraph(
        text('开头' + '😀'.repeat(100)),
        mention('a', '小明'),
        text('好'.repeat(100) + '结尾'),
      ),
    ],
    ['a'],
  );
  const html = renderToStaticMarkup(email);
  const plain = toPlainText(html);
  expect(plain).toContain(
    '…' + '😀'.repeat(80) + '@小明' + '好'.repeat(80) + '…',
  );
  expect(html).not.toMatch(/开头|结尾|�|[\ud800-\udfff]/u);
});

it('omits the excerpt for missing, reassigned, duplicate or standalone mentions', async () => {
  const changed = mention('a', '其他人');
  changed.attrs.entityId = 'other';
  const emails = await sendMentions(
    [
      paragraph(changed, text('不应显示')),
      paragraph(mention('b', '乙'), text('不应显示')),
      paragraph(mention('b', '乙'), text('另一处')),
      paragraph(mention('c', '丙')),
    ],
    ['a', 'b', 'c', 'missing'],
  );
  expect(emails).toHaveLength(4);
  for (const email of emails) {
    const html = renderToStaticMarkup(email);
    expect(html).toContain('Draft');
    expect(html).not.toMatch(/不应显示|另一处|@丙|border-left/);
  }
});

it('sends separate notifications and excerpts for two new mentions of one recipient', async () => {
  const userId = 'recipient';
  const userMentions = ['first', 'second'].map((mentionId) => ({
    userId,
    mentionId,
    actorId: 'authenticated-editor',
  }));
  const { service, notificationService } = createSubject({
    type: 'doc',
    content: userMentions.map(({ mentionId }) =>
      paragraph(mention(mentionId, '小明', userId), text(mentionId)),
    ),
  });
  await service.processPageMention(
    { ...scope, userMentions },
    'https://example.test',
  );
  expect(
    notificationService.create.mock.calls.map(([n]) => n.data.mentionId),
  ).toEqual(['first', 'second']);
  const emails = notificationService.queueEmail.mock.calls.map(
    ([, , , template]) => toPlainText(renderToStaticMarkup(template)),
  );
  expect(emails).toEqual([
    expect.stringContaining('@小明first'),
    expect.stringContaining('@小明second'),
  ]);
});

it('ignores legacy page mention jobs that have no trusted actor', async () => {
  const { service, db, notificationService, spaceMemberRepo } = createSubject();
  const legacy = {
    ...scope,
    userMentions: [
      { userId: 'recipient', mentionId: 'm', creatorId: 'legacy' },
    ],
  };

  await service.processPageMention(
    legacy as unknown as IPageMentionNotificationJob,
    'https://example.test',
  );

  expect(notificationService.create).not.toHaveBeenCalled();
  expect(notificationService.queueEmail).not.toHaveBeenCalled();
  expect(spaceMemberRepo.getUserIdsWithSpaceAccess).not.toHaveBeenCalled();
  expect(db.selectFrom).not.toHaveBeenCalled();
});

it('uses the trusted actor for both notification and email, and keeps recipient checks', async () => {
  const { service, notificationService, spaceMemberRepo } = createSubject();
  const actorId = 'authenticated-editor';
  const data = {
    ...scope,
    oldMentionedUserIds: ['already-mentioned'],
    userMentions: ['recipient', 'already-mentioned', 'no-access', actorId].map(
      (userId) => ({
        userId,
        mentionId: `mention-${userId}`,
        actorId,
        creatorId: 'unused-document-field',
      }),
    ),
  };

  await service.processPageMention(data, 'https://example.test');

  expect(spaceMemberRepo.getUserIdsWithSpaceAccess).toHaveBeenCalledWith(
    ['recipient', 'no-access'],
    'space',
  );
  expect(notificationService.create).toHaveBeenCalledTimes(1);
  expect(notificationService.create).toHaveBeenCalledWith(
    expect.objectContaining({
      userId: 'recipient',
      actorId,
      type: NotificationType.PAGE_USER_MENTION,
    }),
  );
  expect(notificationService.queueEmail).toHaveBeenCalledWith(
    'recipient',
    'notification',
    'Editor mentioned you in Draft',
    expect.anything(),
    NotificationType.PAGE_USER_MENTION,
  );
});

type HistoryRow = {
  pageId: string;
  version: number | null;
  diffStatus: 'ready' | 'pending';
  diffAddedCount: number | null;
  diffDeletedCount: number | null;
  diffChanges: unknown[] | null;
  updatedAt: string;
};

interface HistoryQueryBuilder {
  select: () => HistoryQueryBuilder;
  where: () => HistoryQueryBuilder;
  orderBy: (column: string, direction: string) => HistoryQueryBuilder;
  execute: () => Promise<HistoryRow[]>;
}

interface HistoryReader {
  getLatestHistories(pageIds: string[]): Promise<
    Map<
      string,
      {
        added: number | null;
        deleted: number | null;
        changeCount: number | null;
      }
    >
  >;
}

describe('getLatestHistories', () => {
  function createHistoryService(rows: HistoryRow[]) {
    const orderBy = jest.fn();
    const builder: HistoryQueryBuilder = {
      select: () => builder,
      where: () => builder,
      orderBy: (column: string, direction: string) => {
        orderBy(column, direction);
        return builder;
      },
      execute: async () => rows,
    };
    const db = { selectFrom: jest.fn(() => builder) };
    const service = new PageNotificationService(
      db as unknown as ConstructorParameters<typeof PageNotificationService>[0],
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ) as unknown as HistoryReader;
    return { service, orderBy };
  }

  it('orders by updatedAt then id and keeps only ready diff data', async () => {
    const { service, orderBy } = createHistoryService([
      {
        pageId: 'p1',
        version: null,
        diffStatus: 'ready',
        diffAddedCount: 5,
        diffDeletedCount: 2,
        diffChanges: [{}, {}],
        updatedAt: '2026-12-31T07:00:00.000Z',
      },
      {
        pageId: 'p2',
        version: null,
        diffStatus: 'pending',
        diffAddedCount: 0,
        diffDeletedCount: 0,
        diffChanges: null,
        updatedAt: '2026-12-31T07:00:00.000Z',
      },
    ]);

    const result = await service.getLatestHistories(['p1', 'p2']);

    expect(orderBy).toHaveBeenNthCalledWith(1, 'updatedAt', 'desc');
    expect(orderBy).toHaveBeenNthCalledWith(2, 'id', 'desc');
    expect(result.get('p1')).toMatchObject({
      added: 5,
      deleted: 2,
      changeCount: 2,
    });
    expect(result.get('p2')).toMatchObject({
      added: null,
      deleted: null,
      changeCount: null,
    });
  });

  it('uses only the first row per page', async () => {
    const { service } = createHistoryService([
      {
        pageId: 'p1',
        version: null,
        diffStatus: 'ready',
        diffAddedCount: 9,
        diffDeletedCount: 1,
        diffChanges: [{}],
        updatedAt: '2026-12-31T07:10:00.000Z',
      },
      {
        pageId: 'p1',
        version: null,
        diffStatus: 'ready',
        diffAddedCount: 1,
        diffDeletedCount: 0,
        diffChanges: [],
        updatedAt: '2026-12-31T07:00:00.000Z',
      },
    ]);

    const result = await service.getLatestHistories(['p1']);
    expect(result.get('p1')).toMatchObject({
      added: 9,
      deleted: 1,
      changeCount: 1,
    });
  });
});
