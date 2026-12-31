import { Injectable, Logger } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { KyselyDB } from '@akasha/db/types/kysely.types';
import {
  IPageMentionNotificationJob,
  IPageUpdateNotificationJob,
  IPermissionGrantedNotificationJob,
} from '../../../integrations/queue/constants/queue.interface';
import { NotificationService } from '../notification.service';
import { NotificationType } from '../notification.constants';
import { NotificationRepo } from '@akasha/db/repos/notification/notification.repo';
import { SpaceMemberRepo } from '@akasha/db/repos/space/space-member.repo';
import { PagePermissionRepo } from '@akasha/db/repos/page/page-permission.repo';
import { WatcherRepo } from '@akasha/db/repos/watcher/watcher.repo';
import {
  pageMentionExcerpts,
  pageMentionSectionTitles,
} from './page-mention-excerpts';
import { PageUpdateEmailRateLimiter } from './page-update-email-rate-limiter';
import {
  PageMentionEmail,
  type ExcerptPart,
} from '@akasha/transactional/emails/page-mention-email';
import { PageUpdateEmail } from '@akasha/transactional/emails/page-update-email';
import {
  PageUpdateDigestEmail,
  type DigestPageUpdate,
} from '@akasha/transactional/emails/page-update-digest-email';
import type { ChangeSummary } from '@akasha/transactional/partials/partials';
import { PermissionGrantedEmail } from '@akasha/transactional/emails/permission-granted-email';
import { getPageTitle } from '../../../common/helpers';
import { QueueJob, QueueName } from '../../../integrations/queue/constants';
import type { PageHistoryDiffStatus } from '@akasha/db/repos/page/page-history.repo';

type PageMention = {
  userId: string;
  mentionId: string;
  excerpt?: ExcerptPart[];
};

const PAGE_UPDATE_COOLDOWN_HOURS = 7;
const DIGEST_DELAY_MS = 12 * 60 * 60 * 1000;
const DIFF_STATUS_READY: PageHistoryDiffStatus = 'ready';

type HistorySummary = Required<ChangeSummary> & { updatedAt: Date | string };

@Injectable()
export class PageNotificationService {
  private readonly logger = new Logger(PageNotificationService.name);

  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly notificationService: NotificationService,
    private readonly notificationRepo: NotificationRepo,
    private readonly spaceMemberRepo: SpaceMemberRepo,
    private readonly pagePermissionRepo: PagePermissionRepo,
    private readonly watcherRepo: WatcherRepo,
    private readonly rateLimiter: PageUpdateEmailRateLimiter,
    @InjectQueue(QueueName.NOTIFICATION_QUEUE) private notificationQueue: Queue,
  ) {}

  async processPageMention(data: IPageMentionNotificationJob, appUrl: string) {
    const { userMentions, oldMentionedUserIds, pageId, spaceId, workspaceId } =
      data;

    // Jobs already queued before the rollout still contain unchanged mentions.
    const legacyRecipients = new Set(oldMentionedUserIds);
    const newMentions = userMentions.filter(
      // Old queued jobs have only the client-supplied creatorId; do not use it.
      (m) =>
        typeof m.actorId === 'string' &&
        !!m.actorId &&
        !legacyRecipients.has(m.userId) &&
        m.actorId !== m.userId,
    );

    if (newMentions.length === 0) return;

    const candidateUserIds = [...new Set(newMentions.map((m) => m.userId))];
    const usersWithSpaceAccess =
      await this.spaceMemberRepo.getUserIdsWithSpaceAccess(
        candidateUserIds,
        spaceId,
      );

    const usersWithPageAccess =
      await this.pagePermissionRepo.getUserIdsWithPageAccess(pageId, [
        ...usersWithSpaceAccess,
      ]);
    const usersWithAccess = new Set(usersWithPageAccess);

    const accessibleMentions = newMentions.filter((m) =>
      usersWithAccess.has(m.userId),
    );
    if (accessibleMentions.length === 0) return;

    // Load the latest saved content once, after access checks. Do not put the
    // page body in notification jobs or in the persistent notification data.
    const page = await this.db
      .selectFrom('pages')
      .select('content')
      .where((eb) =>
        eb.and({ id: pageId, workspaceId, spaceId, deletedAt: null }),
      )
      .executeTakeFirst();
    if (!page) return;
    const excerpts = pageMentionExcerpts(page.content, accessibleMentions);
    const sectionTitles = pageMentionSectionTitles(
      page.content,
      accessibleMentions,
    );

    const mentionsByActor = new Map<string, PageMention[]>();
    for (const { actorId, userId, mentionId } of accessibleMentions) {
      const list = mentionsByActor.get(actorId) ?? [];
      list.push({ userId, mentionId, excerpt: excerpts.get(mentionId) });
      mentionsByActor.set(actorId, list);
    }

    for (const [actorId, mentions] of mentionsByActor) {
      await this.notifyMentionedUsers(
        mentions,
        actorId,
        pageId,
        spaceId,
        workspaceId,
        appUrl,
        sectionTitles,
      );
    }
  }

  private async notifyMentionedUsers(
    mentions: PageMention[],
    actorId: string,
    pageId: string,
    spaceId: string,
    workspaceId: string,
    appUrl: string,
    sectionTitles: Map<string, string>,
  ) {
    const context = await this.getPageContext(actorId, pageId, spaceId, appUrl);
    if (!context) return;

    const { actor, pageTitle, basePageUrl, spaceName } = context;

    for (const { userId, mentionId, excerpt } of mentions) {
      const notification = await this.notificationService.create({
        userId,
        workspaceId,
        type: NotificationType.PAGE_USER_MENTION,
        actorId,
        pageId,
        spaceId,
        data: { mentionId },
      });
      if (!notification) continue;

      const subject = `${actor.name} mentioned you in ${pageTitle}`;

      await this.notificationService.queueEmail(
        userId,
        notification.id,
        subject,
        PageMentionEmail({
          actorName: actor.name,
          pageTitle,
          pageUrl: basePageUrl,
          excerpt,
          spaceName,
          sectionTitle: sectionTitles.get(mentionId),
          createdAt: notification.createdAt,
        }),
        NotificationType.PAGE_USER_MENTION,
      );
    }
  }

  async processPermissionGranted(
    data: IPermissionGrantedNotificationJob,
    appUrl: string,
  ) {
    const { userIds, pageId, spaceId, workspaceId, actorId, role } = data;

    if (userIds.length === 0) return;

    const usersWithSpaceAccess =
      await this.spaceMemberRepo.getUserIdsWithSpaceAccess(userIds, spaceId);

    if (usersWithSpaceAccess.size === 0) return;

    const context = await this.getPageContext(actorId, pageId, spaceId, appUrl);
    if (!context) return;

    const { actor, pageTitle, basePageUrl } = context;
    const accessLabel = role === 'writer' ? 'edit' : 'view';

    for (const userId of usersWithSpaceAccess) {
      const notification = await this.notificationService.create({
        userId,
        workspaceId,
        type: NotificationType.PAGE_PERMISSION_GRANTED,
        actorId,
        pageId,
        spaceId,
        data: { role },
      });
      if (!notification) continue;

      const subject = `${actor.name} gave you ${accessLabel} access to ${pageTitle}`;

      await this.notificationService.queueEmail(
        userId,
        notification.id,
        subject,
        PermissionGrantedEmail({
          actorName: actor.name,
          pageTitle,
          pageUrl: basePageUrl,
          accessLabel,
        }),
      );
    }
  }

  async processPageUpdate(data: IPageUpdateNotificationJob, appUrl: string) {
    const { pageId, spaceId, workspaceId, actorIds } = data;

    const watcherIds = await this.watcherRepo.getPageUpdateRecipientIds(
      pageId,
      spaceId,
    );

    if (watcherIds.length === 0) return;

    const actorSet = new Set(actorIds);
    const candidateIds = watcherIds.filter((id) => !actorSet.has(id));
    if (candidateIds.length === 0) return;

    const eligibleUsers = await this.getEligiblePageUpdateUsers(candidateIds);
    if (eligibleUsers.size === 0) return;

    const afterPrefs = [...eligibleUsers.keys()];

    const recentlyNotified =
      await this.notificationRepo.getRecentlyNotifiedUserIds(
        afterPrefs,
        pageId,
        NotificationType.PAGE_UPDATED,
        PAGE_UPDATE_COOLDOWN_HOURS,
      );
    const afterCooldown = afterPrefs.filter((id) => !recentlyNotified.has(id));
    if (afterCooldown.length === 0) return;

    const usersWithSpaceAccess =
      await this.spaceMemberRepo.getUserIdsWithSpaceAccess(
        afterCooldown,
        spaceId,
      );

    const usersWithPageAccess =
      await this.pagePermissionRepo.getUserIdsWithPageAccess(pageId, [
        ...usersWithSpaceAccess,
      ]);
    if (usersWithPageAccess.length === 0) return;

    const recipientIds = new Set(usersWithPageAccess);
    const actorId = actorIds[0];

    const context = await this.getPageContext(actorId, pageId, spaceId, appUrl);
    if (!context) return;

    const { actor, pageTitle, basePageUrl, spaceName } = context;
    const history = (await this.getLatestHistories([pageId])).get(pageId);

    for (const userId of recipientIds) {
      const notification = await this.notificationService.create({
        userId,
        workspaceId,
        type: NotificationType.PAGE_UPDATED,
        actorId,
        pageId,
        spaceId,
      });
      if (!notification) continue;

      const canSend = await this.rateLimiter.canSendEmail(userId);
      if (canSend) {
        await this.notificationService.queueEmail(
          userId,
          notification.id,
          `${actor.name} updated ${pageTitle}`,
          PageUpdateEmail({
            userName: eligibleUsers.get(userId) ?? '',
            actorName: actor.name,
            pageTitle,
            pageUrl: basePageUrl,
            spaceName,
            version: history?.version,
            added: history?.added,
            deleted: history?.deleted,
            changeCount: history?.changeCount,
            updatedAt: history?.updatedAt,
          }),
          NotificationType.PAGE_UPDATED,
        );
      } else {
        const isFirst = await this.rateLimiter.addToDigest(
          userId,
          notification.id,
        );
        if (isFirst) {
          await this.scheduleDigest(userId, workspaceId);
        }
      }
    }
  }

  private async getEligiblePageUpdateUsers(
    userIds: string[],
  ): Promise<Map<string, string>> {
    if (userIds.length === 0) return new Map();

    const users = await this.db
      .selectFrom('users')
      .select(['id', 'name', 'settings'])
      .where('id', 'in', userIds)
      .where('deletedAt', 'is', null)
      .where('deactivatedAt', 'is', null)
      .execute();

    const eligible = new Map<string, string>();
    for (const u of users) {
      const settings = u.settings as any;
      if (settings?.notifications?.['page.updated'] !== false) {
        eligible.set(u.id, u.name);
      }
    }
    return eligible;
  }

  private async scheduleDigest(
    userId: string,
    workspaceId: string,
  ): Promise<void> {
    await this.notificationQueue
      .add(
        QueueJob.PAGE_UPDATE_DIGEST,
        { userId, workspaceId },
        { delay: DIGEST_DELAY_MS, removeOnComplete: true },
      )
      .catch((err) => {
        this.logger.error({ userId, err }, 'Failed to schedule digest');
      });
  }

  async processDigest(userId: string, appUrl: string): Promise<void> {
    const notificationIds = await this.rateLimiter.popDigest(userId);
    if (notificationIds.length === 0) return;

    const [user, notifications] = await Promise.all([
      this.db
        .selectFrom('users')
        .select(['id', 'name'])
        .where('id', '=', userId)
        .executeTakeFirst(),
      this.db
        .selectFrom('notifications')
        .select(['id', 'pageId', 'actorId'])
        .where('id', 'in', notificationIds)
        .execute(),
    ]);

    if (!user || notifications.length === 0) return;

    const pageIds = [
      ...new Set(notifications.map((n) => n.pageId).filter(Boolean)),
    ];
    const actorIds = [
      ...new Set(notifications.map((n) => n.actorId).filter(Boolean)),
    ];

    const allPages = await this.db
      .selectFrom('pages')
      .innerJoin('spaces', 'spaces.id', 'pages.spaceId')
      .select([
        'pages.id',
        'pages.title',
        'pages.slugId',
        'pages.spaceId',
        'spaces.slug as spaceSlug',
        'spaces.name as spaceName',
      ])
      .where('pages.id', 'in', pageIds)
      .execute();

    if (allPages.length === 0) return;

    const spaceIds = [...new Set(allPages.map((p) => p.spaceId))];

    const accessibleSpaceIds = new Set<string>();
    for (const spaceId of spaceIds) {
      const usersWithAccess =
        await this.spaceMemberRepo.getUserIdsWithSpaceAccess([userId], spaceId);
      if (usersWithAccess.has(userId)) accessibleSpaceIds.add(spaceId);
    }

    const spaceFilteredPages = allPages.filter((p) =>
      accessibleSpaceIds.has(p.spaceId),
    );
    if (spaceFilteredPages.length === 0) return;

    const accessiblePageIds = new Set<string>();
    for (const p of spaceFilteredPages) {
      const hasAccess = await this.pagePermissionRepo.getUserIdsWithPageAccess(
        p.id,
        [userId],
      );
      if (hasAccess.includes(userId)) accessiblePageIds.add(p.id);
    }

    const pages = spaceFilteredPages.filter((p) => accessiblePageIds.has(p.id));
    if (pages.length === 0) return;

    const actors =
      actorIds.length > 0
        ? await this.db
            .selectFrom('users')
            .select(['id', 'name'])
            .where('id', 'in', actorIds)
            .execute()
        : [];

    const actorMap = new Map(actors.map((a) => [a.id, a.name]));
    const pageActors = new Map<string, Set<string>>();
    for (const n of notifications) {
      if (!n.pageId || !n.actorId) continue;
      const names = pageActors.get(n.pageId) ?? new Set();
      const name = actorMap.get(n.actorId);
      if (name) names.add(name);
      pageActors.set(n.pageId, names);
    }

    const histories = await this.getLatestHistories(pages.map((p) => p.id));
    const pageUpdates: DigestPageUpdate[] = pages.map((p) => {
      const history = histories.get(p.id);
      return {
        title: getPageTitle(p.title),
        url: `${appUrl}/s/${p.spaceSlug}/p/${p.slugId}`,
        updatedBy: [...(pageActors.get(p.id) ?? [])],
        spaceName: p.spaceName,
        added: history?.added,
        deleted: history?.deleted,
        changeCount: history?.changeCount,
        updatedAt: history?.updatedAt,
      };
    });
    const hasDiff = pageUpdates.some(
      (p) => p.added != null || p.deleted != null,
    );
    const totalAdded = pageUpdates.reduce((sum, p) => sum + (p.added ?? 0), 0);
    const totalDeleted = pageUpdates.reduce(
      (sum, p) => sum + (p.deleted ?? 0),
      0,
    );

    await this.notificationService.queueEmail(
      userId,
      notificationIds[0],
      `Your digest: ${pageUpdates.length} page ${pageUpdates.length === 1 ? 'update' : 'updates'}`,
      PageUpdateDigestEmail({
        userName: user.name,
        pageUpdates,
        totalUpdates: pageUpdates.length,
        totalAdded: hasDiff ? totalAdded : undefined,
        totalDeleted: hasDiff ? totalDeleted : undefined,
      }),
      NotificationType.PAGE_UPDATED,
    );
  }

  private async getPageContext(
    actorId: string,
    pageId: string,
    spaceId: string,
    appUrl: string,
  ) {
    const [actor, page, space] = await Promise.all([
      this.db
        .selectFrom('users')
        .select(['id', 'name'])
        .where('id', '=', actorId)
        .executeTakeFirst(),
      this.db
        .selectFrom('pages')
        .select(['id', 'title', 'slugId'])
        .where('id', '=', pageId)
        .executeTakeFirst(),
      this.db
        .selectFrom('spaces')
        .select(['id', 'slug', 'name'])
        .where('id', '=', spaceId)
        .executeTakeFirst(),
    ]);

    if (!actor || !page || !space) {
      return null;
    }

    const basePageUrl = `${appUrl}/s/${space.slug}/p/${page.slugId}`;

    return {
      actor,
      pageTitle: getPageTitle(page.title),
      basePageUrl,
      spaceName: space.name,
    };
  }

  private async getLatestHistories(
    pageIds: string[],
  ): Promise<Map<string, HistorySummary>> {
    if (pageIds.length === 0) return new Map();
    const rows = await this.db
      .selectFrom('pageHistory')
      .select([
        'pageId',
        'version',
        'diffStatus',
        'diffAddedCount',
        'diffDeletedCount',
        'diffChanges',
        'updatedAt',
      ])
      .where('pageId', 'in', pageIds)
      .orderBy('updatedAt', 'desc')
      .orderBy('id', 'desc')
      .execute();
    const result = new Map<string, HistorySummary>();
    for (const row of rows) {
      if (result.has(row.pageId)) continue;
      const ready = row.diffStatus === DIFF_STATUS_READY;
      result.set(row.pageId, {
        version: row.version,
        added: ready ? row.diffAddedCount : null,
        deleted: ready ? row.diffDeletedCount : null,
        changeCount:
          ready && Array.isArray(row.diffChanges)
            ? row.diffChanges.length
            : null,
        updatedAt: row.updatedAt,
      });
    }
    return result;
  }
}
