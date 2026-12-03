import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { CreateSpaceDto } from '../dto/create-space.dto';
import { SpaceListOptions } from '@akasha/db/repos/space/types';
import { SpaceRepo } from '@akasha/db/repos/space/space.repo';
import { KyselyDB, KyselyTransaction } from '@akasha/db/types/kysely.types';
import { Space, User } from '@akasha/db/types/entity.types';
import { readSpaceKnowledgeIndexMode } from '@akasha/db/types/knowledge-index-mode.types';
import { UpdateSpaceDto } from '../dto/update-space.dto';
import { executeTx } from '@akasha/db/utils';
import { InjectKysely } from 'nestjs-kysely';
import { Feature } from '../../../common/features';
import { SpaceMemberService } from './space-member.service';
import {
  isWorkspaceAdmin,
  SpaceRole,
} from '../../../common/helpers/types/permission';
import { SpaceMemberRepo } from '@akasha/db/repos/space/space-member.repo';
import { nanoIdGen } from '../../../common/helpers';
import { QueueJob, QueueName } from 'src/integrations/queue/constants';
import { Queue } from 'bullmq';
import { InjectQueue } from '@nestjs/bullmq';
import { CursorPaginationResult } from '@akasha/db/pagination/cursor-pagination';
import { ShareRepo } from '@akasha/db/repos/share/share.repo';
import { WorkspaceRepo } from '@akasha/db/repos/workspace/workspace.repo';
import { AnalyticsEventRepo } from '@akasha/db/repos/analytics/analytics-event.repo';
import { LicenseCheckService } from '../../../integrations/environment/license-check.service';
import { AuditEvent, AuditResource } from '../../../common/events/audit-events';
import { diffAuditTrackedFields } from '../../../common/helpers';
import {
  AUDIT_SERVICE,
  IAuditService,
} from '../../../integrations/audit/audit.service';
import { ErrorCode, errorBody } from '../../../common/errors/error-codes';

export const MAX_SELF_CREATED_PERSONAL_SPACES = 20;

@Injectable()
export class SpaceService {
  private readonly logger = new Logger(SpaceService.name);

  constructor(
    private spaceRepo: SpaceRepo,
    private spaceMemberService: SpaceMemberService,
    private spaceMemberRepo: SpaceMemberRepo,
    private shareRepo: ShareRepo,
    private workspaceRepo: WorkspaceRepo,
    private licenseCheckService: LicenseCheckService,
    @InjectKysely() private readonly db: KyselyDB,
    @InjectQueue(QueueName.ATTACHMENT_QUEUE) private attachmentQueue: Queue,
    @Inject(AUDIT_SERVICE) private readonly auditService: IAuditService,
    private readonly analyticsEventRepo: AnalyticsEventRepo,
  ) {}

  async createSpace(
    authUser: User,
    workspaceId: string,
    createSpaceDto: CreateSpaceDto,
    trx?: KyselyTransaction,
  ): Promise<Space> {
    let space = null;

    await executeTx(
      this.db,
      async (trx) => {
        space = await this.create(
          authUser.id,
          workspaceId,
          createSpaceDto,
          trx,
        );

        await this.spaceMemberService.addUserToSpace(
          authUser.id,
          space.id,
          SpaceRole.ADMIN,
          workspaceId,
          trx,
        );
      },
      trx,
    );

    this.auditService.log({
      event: AuditEvent.SPACE_CREATED,
      resourceType: AuditResource.SPACE,
      resourceId: space.id,
      spaceId: space.id,
      changes: {
        after: {
          name: space.name,
          slug: space.slug,
        },
      },
    });

    return { ...space, memberCount: 1 };
  }

  async create(
    userId: string,
    workspaceId: string,
    createSpaceDto: CreateSpaceDto,
    trx?: KyselyTransaction,
  ): Promise<Space> {
    const slugExists = await this.spaceRepo.slugExists(
      createSpaceDto.slug,
      workspaceId,
      trx,
    );
    if (slugExists) {
      throw new BadRequestException(
        errorBody(
          ErrorCode.SPACE_SLUG_TAKEN,
          'Space slug exists. Please use a unique space slug',
        ),
      );
    }

    if (createSpaceDto.type === 'personal') {
      await this.assertPersonalSpaceQuota(userId, workspaceId, trx);
    }

    return await this.spaceRepo.insertSpace(
      {
        name: createSpaceDto.name ?? 'untitled space',
        description: createSpaceDto.description ?? '',
        creatorId: userId,
        personalOwnerId: createSpaceDto.type === 'personal' ? userId : null,
        workspaceId: workspaceId,
        slug: createSpaceDto.slug,
      },
      trx,
    );
  }

  // 默认用户空间不计入；同一用户的并发创建靠 advisory 锁串行
  private async assertPersonalSpaceQuota(
    userId: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<void> {
    if (trx) {
      await this.spaceRepo.lockPersonalSpacesForUser(userId, workspaceId, trx);
    }
    const count = await this.spaceRepo.countSelfCreatedPersonalSpaces({
      userId,
      workspaceId,
      trx,
    });
    if (count >= MAX_SELF_CREATED_PERSONAL_SPACES) {
      throw new BadRequestException(
        errorBody(
          ErrorCode.PERSONAL_SPACE_LIMIT_REACHED,
          `You can create up to ${MAX_SELF_CREATED_PERSONAL_SPACES} private spaces`,
        ),
      );
    }
  }

  async updateSpace(
    updateSpaceDto: UpdateSpaceDto,
    workspaceId: string,
  ): Promise<Space> {
    if (updateSpaceDto?.slug) {
      const slugExists = await this.spaceRepo.slugExists(
        updateSpaceDto.slug,
        workspaceId,
      );

      if (slugExists) {
        throw new BadRequestException(
          errorBody(
            ErrorCode.SPACE_SLUG_TAKEN,
            'Space slug exists. Please use a unique space slug',
          ),
        );
      }
    }

    if (
      typeof updateSpaceDto.disablePublicSharing !== 'undefined' ||
      typeof updateSpaceDto.allowViewerComments !== 'undefined'
    ) {
      const workspace = await this.workspaceRepo.findById(workspaceId, {
        withLicenseKey: true,
      });

      if (
        typeof updateSpaceDto.disablePublicSharing !== 'undefined' &&
        !this.licenseCheckService.hasFeature(
          workspace.licenseKey,
          Feature.SECURITY_SETTINGS,
          workspace.plan,
        )
      ) {
        throw new ForbiddenException(
          errorBody(
            ErrorCode.LICENSE_REQUIRED,
            'This feature requires a valid license',
          ),
        );
      }
    }

    const spaceBefore = await this.spaceRepo.findById(
      updateSpaceDto.spaceId,
      workspaceId,
    );
    const settingsBefore = (spaceBefore?.settings ?? {}) as Record<string, any>;

    const before: Record<string, any> = {};
    const after: Record<string, any> = {};

    let updatedSpace: Space;

    await executeTx(this.db, async (trx) => {
      if (typeof updateSpaceDto.disablePublicSharing !== 'undefined') {
        const prev = settingsBefore?.sharing?.disabled ?? false;
        if (prev !== updateSpaceDto.disablePublicSharing) {
          before.disablePublicSharing = prev;
          after.disablePublicSharing = updateSpaceDto.disablePublicSharing;
        }

        await this.spaceRepo.updateSharingSettings(
          updateSpaceDto.spaceId,
          workspaceId,
          'disabled',
          updateSpaceDto.disablePublicSharing,
          trx,
        );

        if (updateSpaceDto.disablePublicSharing) {
          await this.shareRepo.deleteBySpaceId(updateSpaceDto.spaceId, trx);
        }
      }

      if (typeof updateSpaceDto.allowViewerComments !== 'undefined') {
        const prev = settingsBefore?.comments?.allowViewerComments ?? false;
        if (prev !== updateSpaceDto.allowViewerComments) {
          before.allowViewerComments = prev;
          after.allowViewerComments = updateSpaceDto.allowViewerComments;
        }

        await this.spaceRepo.updateCommentSettings(
          updateSpaceDto.spaceId,
          workspaceId,
          'allowViewerComments',
          updateSpaceDto.allowViewerComments,
          trx,
        );
      }

      if (typeof updateSpaceDto.knowledgeIndexMode !== 'undefined') {
        const prev = readSpaceKnowledgeIndexMode(settingsBefore);
        if (prev !== updateSpaceDto.knowledgeIndexMode) {
          before.knowledgeIndexMode = prev;
          after.knowledgeIndexMode = updateSpaceDto.knowledgeIndexMode;
        }

        await this.spaceRepo.updateKnowledgeSettings(
          updateSpaceDto.spaceId,
          workspaceId,
          'indexMode',
          updateSpaceDto.knowledgeIndexMode,
          trx,
        );
      }

      updatedSpace = await this.spaceRepo.updateSpace(
        {
          name: updateSpaceDto.name,
          description: updateSpaceDto.description,
          slug: updateSpaceDto.slug,
        },
        updateSpaceDto.spaceId,
        workspaceId,
        trx,
      );
    });

    const columnChanges = diffAuditTrackedFields(
      ['name', 'slug', 'description'],
      updateSpaceDto,
      spaceBefore,
      updatedSpace,
    );
    if (columnChanges) {
      Object.assign(before, columnChanges.before);
      Object.assign(after, columnChanges.after);
    }

    if (Object.keys(after).length > 0) {
      this.auditService.log({
        event: AuditEvent.SPACE_UPDATED,
        resourceType: AuditResource.SPACE,
        resourceId: updateSpaceDto.spaceId,
        spaceId: updateSpaceDto.spaceId,
        changes: { before, after },
      });
    }

    return updatedSpace;
  }

  async getSpaceInfo(spaceId: string, workspaceId: string): Promise<Space> {
    const space = await this.spaceRepo.findById(spaceId, workspaceId, {
      includeMemberCount: true,
    });
    if (!space) {
      throw new NotFoundException('Space not found');
    }

    return space;
  }

  async getWorkspaceSpaces(
    workspaceId: string,
    pagination: SpaceListOptions,
    allowedSpaceIds?: string[],
  ): Promise<CursorPaginationResult<Space>> {
    return this.spaceRepo.getSpacesInWorkspace(
      workspaceId,
      pagination,
      allowedSpaceIds,
    );
  }

  async deleteSpace(
    spaceId: string,
    workspaceId: string,
    actor: Pick<User, 'id' | 'role'>,
  ): Promise<void> {
    const space = await this.spaceRepo.findById(spaceId, workspaceId);
    if (!space) {
      throw new NotFoundException('Space not found');
    }
    if (space.isDefaultPersonal) {
      throw new BadRequestException(
        errorBody(
          ErrorCode.PERSONAL_SPACE_PROTECTED,
          'The default personal space cannot be deleted',
        ),
      );
    }
    if (
      space.personalOwnerId &&
      space.creatorId !== actor.id &&
      !isWorkspaceAdmin(actor.role)
    ) {
      throw new ForbiddenException(
        'Only the creator or a workspace admin can delete this personal space',
      );
    }

    await this.spaceRepo.deleteSpace(spaceId, workspaceId);
    await this.attachmentQueue.add(QueueJob.DELETE_SPACE_ATTACHMENTS, space);

    await this.analyticsEventRepo
      .insertSpaceDeleted({
        workspaceId,
        userId: actor.id,
        spaceId,
        spaceCreatedAt: new Date(space.createdAt),
        name: space.name,
        isPersonalSpace: space.personalOwnerId !== null,
        isDefaultPersonal: space.isDefaultPersonal,
      })
      .catch((error) =>
        this.logger.warn(
          { err: error },
          'Failed to record space_deleted event',
        ),
      );

    this.auditService.log({
      event: AuditEvent.SPACE_DELETED,
      resourceType: AuditResource.SPACE,
      resourceId: spaceId,
      spaceId: spaceId,
      changes: {
        before: {
          name: space.name,
          slug: space.slug,
          description: space.description,
        },
      },
    });
  }

  async ensurePersonalSpace(
    user: User,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<Space> {
    return executeTx(
      this.db,
      async (activeTrx) => {
        await this.spaceRepo.lockPersonalSpacesForUser(
          user.id,
          workspaceId,
          activeTrx,
        );
        const existingSpace = await this.spaceRepo.findPersonalSpaceForUser({
          userId: user.id,
          workspaceId,
          trx: activeTrx,
        });
        if (existingSpace) {
          return existingSpace;
        }

        const space = await this.spaceRepo.insertPersonalSpace(
          {
            name: user.name ? `${user.name}(${user.email})` : user.email,
            logo: user.avatarUrl ?? null,
            creatorId: user.id,
            personalOwnerId: user.id,
            workspaceId,
            slug: nanoIdGen(8),
          },
          activeTrx,
        );

        if (space) {
          await this.spaceMemberService.addUserToSpace(
            user.id,
            space.id,
            SpaceRole.ADMIN,
            workspaceId,
            activeTrx,
          );
          return space;
        }

        const concurrentSpace = await this.spaceRepo.findPersonalSpaceForUser({
          userId: user.id,
          workspaceId,
          trx: activeTrx,
        });
        if (!concurrentSpace) {
          throw new Error('Failed to create personal space');
        }
        return concurrentSpace;
      },
      trx,
    );
  }
}
