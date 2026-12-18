import { IPageMentionNotificationJob } from '../../../integrations/queue/constants/queue.interface';
import { NotificationType } from '../notification.constants';
import { PageNotificationService } from './page.notification';

const scope = {
  oldMentionedUserIds: ['already-mentioned'],
  pageId: 'page',
  spaceId: 'space',
  workspaceId: 'workspace',
};

function createSubject() {
  const rows = {
    users: { id: 'authenticated-editor', name: 'Editor' },
    pages: { id: 'page', title: 'Draft', slugId: 'draft' },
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
