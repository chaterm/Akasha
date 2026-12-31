import { Injectable, Logger } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB } from '@akasha/db/types/kysely.types';
import {
  ICommentNotificationJob,
  ICommentResolvedNotificationJob,
} from '../../../integrations/queue/constants/queue.interface';
import { NotificationService } from '../notification.service';
import { NotificationType } from '../notification.constants';
import { SpaceMemberRepo } from '@akasha/db/repos/space/space-member.repo';
import { PagePermissionRepo } from '@akasha/db/repos/page/page-permission.repo';
import { WatcherRepo } from '@akasha/db/repos/watcher/watcher.repo';
import { CommentMentionEmail } from '@akasha/transactional/emails/comment-mention-email';
import { CommentCreateEmail } from '@akasha/transactional/emails/comment-created-email';
import { CommentResolvedEmail } from '@akasha/transactional/emails/comment-resolved-email';
import { getPageTitle } from '../../../common/helpers';
import { commentTextExcerpt } from './comment-excerpts';

@Injectable()
export class CommentNotificationService {
  private readonly logger = new Logger(CommentNotificationService.name);

  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly notificationService: NotificationService,
    private readonly spaceMemberRepo: SpaceMemberRepo,
    private readonly pagePermissionRepo: PagePermissionRepo,
    private readonly watcherRepo: WatcherRepo,
  ) {}

  async processComment(data: ICommentNotificationJob, appUrl: string) {
    const {
      commentId,
      parentCommentId,
      pageId,
      spaceId,
      workspaceId,
      actorId,
      mentionedUserIds,
      notifyWatchers,
    } = data;

    const context = await this.getCommentContext(
      actorId,
      pageId,
      spaceId,
      commentId,
      appUrl,
    );
    if (!context) return;

    const {
      actor,
      pageTitle,
      commentUrl,
      spaceName,
      comment,
      createdAt,
      isReply,
      selection,
    } = context;
    const notifiedUserIds = new Set<string>();
    notifiedUserIds.add(actorId);

    const recipientIds = parentCommentId
      ? await this.getThreadParticipantIds(parentCommentId)
      : notifyWatchers
        ? await this.watcherRepo.getPageWatcherIds(pageId)
        : [];

    const allCandidateIds = [
      ...new Set([...mentionedUserIds, ...recipientIds]),
    ];
    const usersWithSpaceAccess =
      await this.spaceMemberRepo.getUserIdsWithSpaceAccess(
        allCandidateIds,
        spaceId,
      );

    const usersWithPageAccess =
      await this.pagePermissionRepo.getUserIdsWithPageAccess(pageId, [
        ...usersWithSpaceAccess,
      ]);
    const usersWithAccess = new Set(usersWithPageAccess);
    const nameOf = await this.getUserNames(allCandidateIds);

    for (const userId of mentionedUserIds) {
      if (!usersWithAccess.has(userId)) continue;

      const notification = await this.notificationService.create({
        userId,
        workspaceId,
        type: NotificationType.COMMENT_USER_MENTION,
        actorId,
        pageId,
        spaceId,
        commentId,
      });
      if (!notification) continue;

      await this.notificationService.queueEmail(
        userId,
        notification.id,
        `${actor.name} mentioned you in a comment`,
        CommentMentionEmail({
          actorName: actor.name,
          pageTitle,
          commentUrl,
          userName: nameOf.get(userId),
          spaceName,
          createdAt,
          selection,
          excerpt: commentTextExcerpt(comment?.content, [userId]),
        }),
        NotificationType.COMMENT_USER_MENTION,
      );

      notifiedUserIds.add(userId);
    }

    for (const recipientId of recipientIds) {
      if (notifiedUserIds.has(recipientId)) continue;
      if (!usersWithAccess.has(recipientId)) continue;

      const notification = await this.notificationService.create({
        userId: recipientId,
        workspaceId,
        type: NotificationType.COMMENT_CREATED,
        actorId,
        pageId,
        spaceId,
        commentId,
      });
      if (!notification) continue;

      await this.notificationService.queueEmail(
        recipientId,
        notification.id,
        `${actor.name} ${isReply ? 'replied to a comment on' : 'commented on'} ${pageTitle}`,
        CommentCreateEmail({
          actorName: actor.name,
          pageTitle,
          commentUrl,
          userName: nameOf.get(recipientId),
          spaceName,
          createdAt,
          isReply,
          selection,
          excerpt: commentTextExcerpt(comment?.content, [recipientId]),
        }),
        NotificationType.COMMENT_CREATED,
      );
    }
  }

  async processResolved(data: ICommentResolvedNotificationJob, appUrl: string) {
    const {
      commentId,
      commentCreatorId,
      pageId,
      spaceId,
      workspaceId,
      actorId,
    } = data;

    if (commentCreatorId === actorId) return;

    const context = await this.getCommentContext(
      actorId,
      pageId,
      spaceId,
      commentId,
      appUrl,
    );
    if (!context) return;

    const {
      actor,
      pageTitle,
      commentUrl,
      spaceName,
      comment,
      selection,
      resolvedAt,
    } = context;

    const roles = await this.spaceMemberRepo.getUserSpaceRoles(
      commentCreatorId,
      spaceId,
    );

    if (!roles) {
      this.logger.debug(
        { userId: commentCreatorId, spaceId },
        'Skipping resolved notification: no space access',
      );
      return;
    }

    const hasPageAccess =
      await this.pagePermissionRepo.getUserIdsWithPageAccess(pageId, [
        commentCreatorId,
      ]);
    if (hasPageAccess.length === 0) return;

    const notification = await this.notificationService.create({
      userId: commentCreatorId,
      workspaceId,
      type: NotificationType.COMMENT_RESOLVED,
      actorId,
      pageId,
      spaceId,
      commentId,
    });
    if (!notification) return;

    const subject = `${actor.name} resolved a comment on ${pageTitle}`;
    const creatorNames = await this.getUserNames([commentCreatorId]);

    await this.notificationService.queueEmail(
      commentCreatorId,
      notification.id,
      subject,
      CommentResolvedEmail({
        actorName: actor.name,
        pageTitle,
        commentUrl,
        userName: creatorNames.get(commentCreatorId),
        spaceName,
        resolvedAt: resolvedAt ?? notification.createdAt,
        selection,
        excerpt: commentTextExcerpt(comment?.content),
      }),
      NotificationType.COMMENT_RESOLVED,
    );
  }

  private async getUserNames(userIds: string[]): Promise<Map<string, string>> {
    if (userIds.length === 0) return new Map();
    const users = await this.db
      .selectFrom('users')
      .select(['id', 'name'])
      .where('id', 'in', userIds)
      .execute();
    return new Map(users.map((user) => [user.id, user.name]));
  }

  private async getThreadParticipantIds(
    parentCommentId: string,
  ): Promise<string[]> {
    const participants = await this.db
      .selectFrom('comments')
      .select('creatorId')
      .where((eb) =>
        eb.or([
          eb('id', '=', parentCommentId),
          eb('parentCommentId', '=', parentCommentId),
        ]),
      )
      .execute();

    return [...new Set(participants.map((p) => p.creatorId))];
  }

  private async getCommentContext(
    actorId: string,
    pageId: string,
    spaceId: string,
    commentId: string,
    appUrl: string,
  ) {
    const [actor, page, space, comment] = await Promise.all([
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
      this.db
        .selectFrom('comments')
        .select([
          'content',
          'selection',
          'createdAt',
          'parentCommentId',
          'resolvedAt',
        ])
        .where('id', '=', commentId)
        .executeTakeFirst(),
    ]);

    if (!actor || !page || !space) {
      return null;
    }

    const pageUrl = `${appUrl}/s/${space.slug}/p/${page.slugId}`;
    const commentUrl = `${pageUrl}?commentId=${commentId}`;

    return {
      actor,
      pageTitle: getPageTitle(page.title),
      commentUrl,
      spaceName: space.name,
      comment,
      createdAt: comment?.createdAt,
      isReply: !!comment?.parentCommentId,
      selection: comment?.selection,
      resolvedAt: comment?.resolvedAt ?? null,
    };
  }
}
