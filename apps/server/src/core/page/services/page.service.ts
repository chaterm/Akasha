import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { CreatePageDto, ContentFormat } from '../dto/create-page.dto';
import { ContentOperation, UpdatePageDto } from '../dto/update-page.dto';
import { PageRepo } from '@akasha/db/repos/page/page.repo';
import { PagePermissionRepo } from '@akasha/db/repos/page/page-permission.repo';
import {
  InsertablePage,
  Page,
  UpdatablePage,
  User,
} from '@akasha/db/types/entity.types';
import { PaginationOptions } from '@akasha/db/pagination/pagination-options';
import {
  CursorPaginationResult,
  executeWithCursorPagination,
} from '@akasha/db/pagination/cursor-pagination';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB, KyselyTransaction } from '@akasha/db/types/kysely.types';
import {
  generateJitteredKeyBetween,
  generateNJitteredKeysBetween,
} from 'fractional-indexing-jittered';
import { MovePageDto } from '../dto/move-page.dto';
import { generateSlugId } from '../../../common/helpers';
import { getPageTitle } from '../../../common/helpers';
import { executeTx, dbOrTx } from '@akasha/db/utils';
import { isWeeklyReportDraft } from '../../weekly-report/weekly-report-draft';
import { normalizeWeeklyReportContent } from '../../weekly-report/weekly-report-content';
import { AttachmentRepo } from '@akasha/db/repos/attachment/attachment.repo';
import { v7 as uuid7 } from 'uuid';
import {
  createYdocFromJson,
  getAttachmentIds,
  getProsemirrorContent,
  isAttachmentNode,
  removeMarkTypeFromDoc,
} from '../../../common/helpers/prosemirror/utils';
import {
  htmlToJson,
  isSameDocIgnoringIds,
  jsonToNode,
  jsonToText,
} from 'src/collaboration/collaboration.util';
import {
  CopyPageMapEntry,
  ICopyPageAttachment,
} from '../dto/duplicate-page.dto';
import { Node as PMNode } from '@tiptap/pm/model';
import { StorageService } from '../../../integrations/storage/storage.service';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QueueJob, QueueName } from '../../../integrations/queue/constants';
import { EventName } from '../../../common/events/event.contants';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { CollaborationGateway } from '../../../collaboration/collaboration.gateway';
import type {
  PageEditOp,
  PageEditOutcome,
} from '../../../collaboration/page-edit/page-edit.types';
import {
  INTERNAL_LINK_REGEX,
  extractPageSlugId,
} from '../../../integrations/export/utils';
import { markdownToHtml } from '@docmost/editor-ext';
import {
  legacyNormalizeOptions,
  normalizeEditorDocument,
  type NormalizeEditorOptions,
} from '../../../collaboration/content-validation';
import { WatcherService } from '../../watcher/watcher.service';
import { sql } from 'kysely';
import { TransclusionService } from '../transclusion/transclusion.service';
import { LabelRepo } from '@akasha/db/repos/label/label.repo';
import { ErrorCode, errorBody } from '../../../common/errors/error-codes';
import { UserRole } from '../../../common/helpers/types/permission';
import {
  PageAttachmentRehomeService,
  remapAttachmentsInJson,
} from '../../attachment/services/page-attachment-rehome.service';

import {
  SPACE_ACCESS_CHANGED,
  SpaceAccessChange,
} from '../../../common/events/space-access-events';

@Injectable()
export class PageService {
  private readonly logger = new Logger(PageService.name);

  constructor(
    private pageRepo: PageRepo,
    private pagePermissionRepo: PagePermissionRepo,
    private attachmentRepo: AttachmentRepo,
    @InjectKysely() private readonly db: KyselyDB,
    private readonly storageService: StorageService,
    @InjectQueue(QueueName.ATTACHMENT_QUEUE) private attachmentQueue: Queue,
    @InjectQueue(QueueName.GENERAL_QUEUE) private generalQueue: Queue,
    private eventEmitter: EventEmitter2,
    private collaborationGateway: CollaborationGateway,
    private readonly watcherService: WatcherService,
    private readonly transclusionService: TransclusionService,
    private readonly attachmentRehome: PageAttachmentRehomeService,
    private readonly labelRepo: LabelRepo,
  ) {}

  async findById(
    pageId: string,
    includeContent?: boolean,
    includeYdoc?: boolean,
    includeSpace?: boolean,
  ): Promise<Page> {
    return this.pageRepo.findById(pageId, {
      includeContent,
      includeYdoc,
      includeSpace,
    });
  }

  async create(
    userId: string,
    workspaceId: string,
    createPageDto: CreatePageDto,
    options?: { trx: KyselyTransaction; deferCreatedEffects: true },
  ): Promise<Page> {
    let parentPageId = undefined;

    if (createPageDto.parentPageId) {
      const parentPage = await this.pageRepo.findById(
        createPageDto.parentPageId,
        { trx: options?.trx },
      );

      if (
        !parentPage ||
        parentPage.deletedAt ||
        parentPage.spaceId !== createPageDto.spaceId
      ) {
        throw new NotFoundException('Parent page not found');
      }

      parentPageId = parentPage.id;
    }

    const pageId = uuid7();
    let content = undefined;
    let textContent = undefined;
    let ydoc = undefined;

    if (createPageDto?.content && createPageDto?.format) {
      let prosemirrorJson = await this.parseProsemirrorContent(
        createPageDto.content,
        createPageDto.format,
      );

      const attachmentIds = getAttachmentIds(prosemirrorJson);
      if (attachmentIds.length > 0) {
        const remap = await this.attachmentRehome.copyForeignAttachments(
          attachmentIds,
          { pageId, spaceId: createPageDto.spaceId, workspaceId },
          userId,
          options?.trx,
        );
        prosemirrorJson = remapAttachmentsInJson(prosemirrorJson, remap);
      }

      content = prosemirrorJson;
      textContent = jsonToText(prosemirrorJson);
      ydoc = createYdocFromJson(prosemirrorJson);
    }

    const page = await this.pageRepo.insertPage(
      {
        id: pageId,
        slugId: generateSlugId(),
        title: createPageDto.title,
        position: await this.nextPagePosition(
          createPageDto.spaceId,
          parentPageId,
          options?.trx,
        ),
        icon: createPageDto.icon,
        parentPageId: parentPageId,
        spaceId: createPageDto.spaceId,
        creatorId: userId,
        workspaceId: workspaceId,
        lastUpdatedById: userId,
        content,
        textContent,
        ydoc,
      },
      options?.trx,
      options?.deferCreatedEffects ? { deferCreatedEvent: true } : undefined,
    );

    if (!options?.deferCreatedEffects)
      this.generalQueue
        .add(QueueJob.ADD_PAGE_WATCHERS, {
          userIds: [userId],
          pageId: page.id,
          spaceId: createPageDto.spaceId,
          workspaceId,
        })
        .catch((err) =>
          this.logger.warn({ err }, 'Failed to queue add-page-watchers'),
        );

    return page;
  }

  async nextPagePosition(
    spaceId: string,
    parentPageId?: string,
    trx?: KyselyTransaction,
  ) {
    const lastPosition = await this.findLastPagePosition(
      spaceId,
      parentPageId,
      trx,
    );
    return generateJitteredKeyBetween(lastPosition, null);
  }

  private async findLastPagePosition(
    spaceId: string,
    parentPageId?: string,
    trx?: KyselyTransaction,
  ): Promise<string | null> {
    const lastPage = await dbOrTx(this.db, trx)
      .selectFrom('pages')
      .select(['position'])
      .where('spaceId', '=', spaceId)
      .where('deletedAt', 'is', null)
      .where('parentPageId', parentPageId ? '=' : 'is', parentPageId || null)
      .orderBy('position', (ob) => ob.collate('C').desc())
      .limit(1)
      .executeTakeFirst();
    return lastPage?.position ?? null;
  }

  async update(
    page: Page,
    updatePageDto: UpdatePageDto,
    user: User,
  ): Promise<Page> {
    if (page.deletedAt) {
      throw new NotFoundException('Page not found');
    }

    const fillingWeeklyDraft =
      isWeeklyReportDraft(page.content as any) &&
      updatePageDto.content !== undefined &&
      updatePageDto.operation === 'replace' &&
      updatePageDto.format === 'json';
    if (fillingWeeklyDraft) {
      if (page.isLocked)
        throw new ForbiddenException(
          errorBody(ErrorCode.PAGE_DRAFT_LOCKED, 'The draft page is locked'),
        );
      updatePageDto = {
        ...updatePageDto,
        content: normalizeWeeklyReportContent(updatePageDto.content as any),
      };
    }

    const metadata: UpdatablePage = {};
    if (updatePageDto.title !== undefined && updatePageDto.title !== page.title)
      metadata.title = updatePageDto.title;
    if (updatePageDto.icon !== undefined && updatePageDto.icon !== page.icon)
      metadata.icon = updatePageDto.icon;
    const hasMetadataChange = Object.keys(metadata).length > 0;

    let hasContentChange = false;
    let prosemirrorJson: any;
    if (
      updatePageDto.content &&
      updatePageDto.operation &&
      updatePageDto.format
    ) {
      prosemirrorJson = await this.parseProsemirrorContent(
        updatePageDto.content,
        updatePageDto.format,
        updatePageDto.operation === 'replace'
          ? legacyNormalizeOptions(page.content)
          : undefined,
      );
      const replaceIsNoOp =
        updatePageDto.operation === 'replace' &&
        isSameDocIgnoringIds(page.content, prosemirrorJson);
      const appendIsNoOp =
        updatePageDto.operation !== 'replace' &&
        prosemirrorJson?.content?.length === 0;

      hasContentChange = !replaceIsNoOp && !appendIsNoOp;
    }

    if (hasMetadataChange) {
      const contributors = new Set<string>(page.contributorIds);
      contributors.add(user.id);

      const updatePageData = {
        ...metadata,
        lastUpdatedById: user.id,
        sourceLastUpdatedByName: null,
        contributorIds: Array.from(contributors),
      };
      if (fillingWeeklyDraft) {
        await this.pageRepo.updatePage(updatePageData, page.id, undefined, {
          skipKnowledgeCompile: true,
        });
      } else {
        await this.pageRepo.updatePage(updatePageData, page.id);
      }
    }

    if (hasContentChange) {
      await this.updatePageContent(
        page.id,
        prosemirrorJson,
        updatePageDto.operation,
        user,
      );
    }

    if (hasMetadataChange || hasContentChange) {
      this.generalQueue
        .add(QueueJob.ADD_PAGE_WATCHERS, {
          userIds: [user.id],
          pageId: page.id,
          spaceId: page.spaceId,
          workspaceId: page.workspaceId,
        })
        .catch((err) =>
          this.logger.warn({ err }, 'Failed to queue add-page-watchers'),
        );
    }

    return await this.pageRepo.findById(page.id, {
      includeSpace: true,
      includeContent: true,
      includeCreator: true,
      includeLastUpdatedBy: true,
      includeContributors: true,
    });
  }

  private async updatePageContent(
    pageId: string,
    prosemirrorJson: any,
    operation: ContentOperation,
    user: User,
  ): Promise<void> {
    const documentName = `page.${pageId}`;
    await this.collaborationGateway.handleYjsEvent(
      'updatePageContent',
      documentName,
      { operation, prosemirrorJson, user },
    );
  }

  async editPageContent(
    pageId: string,
    ops: PageEditOp[],
    user: User,
  ): Promise<PageEditOutcome[]> {
    return this.collaborationGateway.editPageContent(
      `page.${pageId}`,
      ops,
      user,
    );
  }

  async notifyAccessChange(change: SpaceAccessChange) {
    await this.eventEmitter.emitAsync(SPACE_ACCESS_CHANGED, change);
  }

  async getSidebarPages(
    spaceId: string,
    pagination: PaginationOptions,
    pageId?: string,
    userId?: string,
    spaceCanEdit?: boolean,
    assignedOnly = false,
  ): Promise<CursorPaginationResult<Partial<Page> & { hasChildren: boolean }>> {
    let query = this.db
      .selectFrom('pages')
      .select([
        'id',
        'slugId',
        'title',
        'icon',
        'position',
        'parentPageId',
        'spaceId',
        'creatorId',
        'updatedAt',
        'deletedAt',
      ])
      .select((eb) => this.pageRepo.withHasChildren(eb))
      .where('deletedAt', 'is', null)
      .where('spaceId', '=', spaceId);

    if (assignedOnly && userId) {
      query = query.where(this.pagePermissionRepo.assignedReadablePage(userId));
      query = pageId
        ? query.where('parentPageId', '=', pageId)
        : query.where(this.pagePermissionRepo.assignedPageRootFilter(userId));
    } else if (pageId) {
      query = query.where('parentPageId', '=', pageId);
    } else {
      query = query.where('parentPageId', 'is', null);
    }

    const result = await executeWithCursorPagination(query, {
      perPage: pagination.limit,
      cursor: pagination.cursor,
      beforeCursor: pagination.beforeCursor,
      fields: [
        {
          expression: 'position',
          direction: 'asc',
          orderModifier: (ob) => ob.collate('C').asc(),
          cursorExpression: sql`position collate "C"`,
        },
        { expression: 'id', direction: 'asc' },
      ],
      parseCursor: (cursor) => ({
        position: cursor.position,
        id: cursor.id,
      }),
    });

    if (userId && result.items.length > 0) {
      if (
        !assignedOnly &&
        !(await this.pagePermissionRepo.hasRestrictedPagesInSpace(spaceId))
      ) {
        result.items = result.items.map((p: any) => ({
          ...p,
          canEdit: spaceCanEdit ?? true,
        }));
      } else {
        const pageIds = result.items.map((p: any) => p.id);

        const accessiblePages =
          await this.pagePermissionRepo.filterAccessiblePageIdsWithPermissions(
            pageIds,
            userId,
          );

        const permissionMap = new Map(
          accessiblePages.map((p) => [p.id, p.canEdit]),
        );

        result.items = result.items
          .filter((p: any) => permissionMap.has(p.id))
          .map((p: any) => ({
            ...p,
            canEdit:
              permissionMap.get(p.id) &&
              (assignedOnly || (spaceCanEdit ?? true)),
            ...(assignedOnly && { parentPageId: pageId ?? null }),
          }));

        const pagesWithChildren = result.items.filter(
          (p: any) => p.hasChildren,
        );
        if (pagesWithChildren.length > 0) {
          const parentIds = pagesWithChildren.map((p: any) => p.id);
          const parentsWithAccessibleChildren =
            await this.pagePermissionRepo.getParentIdsWithAccessibleChildren(
              parentIds,
              userId,
            );
          const hasAccessibleChildrenSet = new Set(
            parentsWithAccessibleChildren,
          );

          result.items = result.items.map((p: any) => ({
            ...p,
            hasChildren: p.hasChildren && hasAccessibleChildrenSet.has(p.id),
          }));
        }
      }
    }

    return result;
  }

  async movePageToSpace(rootPage: Page, spaceId: string, userId: string) {
    const allPages = await this.pageRepo.getPageAndDescendants(rootPage.id, {
      includeContent: false,
    });

    const accessiblePages = await this.filterAccessibleTreePages(
      allPages,
      rootPage.id,
      userId,
      rootPage.spaceId,
    );
    const accessibleIds = new Set(accessiblePages.map((p) => p.id));

    const pagesToOrphan = allPages.filter(
      (p) =>
        !accessibleIds.has(p.id) &&
        p.parentPageId &&
        accessibleIds.has(p.parentPageId),
    );

    const pageIdsToMove = accessiblePages.map((p) => p.id);
    const childPageIds = pageIdsToMove.filter((id) => id !== rootPage.id);
    const updatedPageIds = await executeTx(this.db, async (trx) => {
      const updatedIds: string[] = [];
      if (pagesToOrphan.length > 0) {
        const lastPosition = await this.findLastPagePosition(
          rootPage.spaceId,
          null,
          trx,
        );
        const positions = generateNJitteredKeysBetween(
          lastPosition,
          null,
          pagesToOrphan.length,
        );
        const detachedIds = await this.pageRepo.detachPagesToSpaceRoot(
          {
            spaceId: rootPage.spaceId,
            pageIds: pagesToOrphan.map((page) => page.id),
            positions,
          },
          trx,
        );
        updatedIds.push(...detachedIds);
      }

      const nextPosition = await this.nextPagePosition(spaceId, null, trx);
      const rootUpdate = await this.pageRepo.updatePage(
        { spaceId, parentPageId: null, position: nextPosition },
        rootPage.id,
        trx,
        { skipEvent: true },
      );
      if (rootUpdate.numUpdatedRows > 0n) updatedIds.push(rootPage.id);

      if (childPageIds.length > 0) {
        updatedIds.push(
          ...(await this.pageRepo.movePagesToSpace(childPageIds, spaceId, trx)),
        );
      }

      if (pageIdsToMove.length > 0) {
        await trx
          .deleteFrom('pageAccess')
          .where('pageId', 'in', pageIdsToMove)
          .execute();

        await trx
          .updateTable('shares')
          .set({ spaceId: spaceId })
          .where('pageId', 'in', pageIdsToMove)
          .execute();

        await trx
          .updateTable('comments')
          .set({ spaceId: spaceId })
          .where('pageId', 'in', pageIdsToMove)
          .execute();

        await trx
          .updateTable('pageVerifications')
          .set({ spaceId: spaceId })
          .where('pageId', 'in', pageIdsToMove)
          .execute();

        await trx
          .updateTable('notifications')
          .set({ spaceId: spaceId })
          .where('pageId', 'in', pageIdsToMove)
          .execute();

        await this.attachmentRepo.updateAttachmentsByPageId(
          { spaceId },
          pageIdsToMove,
          trx,
        );

        await this.watcherService.movePageWatchersToSpace(
          pageIdsToMove,
          spaceId,
          {
            trx,
          },
        );
      }
      return updatedIds;
    });

    if (updatedPageIds.length > 0) {
      await this.notifyAccessChange({
        spaceId: rootPage.spaceId,
        pageIds: updatedPageIds,
      });
      this.eventEmitter.emit(EventName.PAGE_UPDATED, {
        pageIds: updatedPageIds,
        workspaceId: rootPage.workspaceId,
        skipKnowledgeCompile: false,
      });
    }
    return { childPageIds };
  }

  async duplicatePage(
    rootPage: Page,
    targetSpaceId: string | undefined,
    authUser: User,
  ) {
    const spaceId = targetSpaceId || rootPage.spaceId;
    const isDuplicateInSameSpace =
      !targetSpaceId || targetSpaceId === rootPage.spaceId;

    let nextPosition: string;

    if (isDuplicateInSameSpace) {
      nextPosition = generateJitteredKeyBetween(rootPage.position, null);
    } else {
      nextPosition = await this.nextPagePosition(spaceId);
    }

    const allPages = await this.pageRepo.getPageAndDescendants(rootPage.id, {
      includeContent: true,
    });

    const pages = await this.filterAccessibleTreePages(
      allPages,
      rootPage.id,
      authUser.id,
      rootPage.spaceId,
    );

    const pageMap = new Map<string, CopyPageMapEntry>();
    pages.forEach((page) => {
      pageMap.set(page.id, {
        newPageId: uuid7(),
        newSlugId: generateSlugId(),
        oldSlugId: page.slugId,
      });
    });

    const slugIdMap = new Map<string, CopyPageMapEntry>();
    for (const [, entry] of pageMap) {
      slugIdMap.set(entry.oldSlugId, entry);
    }

    const attachmentMap = new Map<string, ICopyPageAttachment>();

    const insertablePages: InsertablePage[] = await Promise.all(
      pages.map(async (page) => {
        const pageContent = getProsemirrorContent(page.content);
        const pageFromMap = pageMap.get(page.id);

        const doc = jsonToNode(pageContent);
        const prosemirrorDoc = removeMarkTypeFromDoc(doc, 'comment');

        const attachmentIds = getAttachmentIds(prosemirrorDoc.toJSON());

        if (attachmentIds.length > 0) {
          attachmentIds.forEach((attachmentId: string) => {
            const newPageId = pageFromMap.newPageId;
            const newAttachmentId = uuid7();
            attachmentMap.set(attachmentId, {
              newPageId: newPageId,
              oldPageId: page.id,
              oldAttachmentId: attachmentId,
              newAttachmentId: newAttachmentId,
            });

            prosemirrorDoc.descendants((node: PMNode) => {
              if (isAttachmentNode(node.type.name)) {
                if (node.attrs.attachmentId === attachmentId) {
                  //@ts-ignore
                  node.attrs.attachmentId = newAttachmentId;

                  if (node.attrs.src) {
                    //@ts-ignore
                    node.attrs.src = node.attrs.src.replace(
                      attachmentId,
                      newAttachmentId,
                    );
                  }
                  if (node.attrs.src) {
                    //@ts-ignore
                    node.attrs.src = node.attrs.src.replace(
                      attachmentId,
                      newAttachmentId,
                    );
                  }
                }
              }
            });
          });
        }

        prosemirrorDoc.descendants((node: PMNode) => {
          if (
            node.type.name === 'mention' &&
            node.attrs.entityType === 'page'
          ) {
            const referencedPageId = node.attrs.entityId;

            if (referencedPageId && pageMap.has(referencedPageId)) {
              const mappedPage = pageMap.get(referencedPageId);
              //@ts-ignore
              node.attrs.entityId = mappedPage.newPageId;
              //@ts-ignore
              node.attrs.slugId = mappedPage.newSlugId;
            }
          }

          if (node.type.name === 'transclusionReference') {
            const sourcePageId = node.attrs.sourcePageId;
            if (sourcePageId && pageMap.has(sourcePageId)) {
              const mappedPage = pageMap.get(sourcePageId);
              //@ts-ignore
              node.attrs.sourcePageId = mappedPage.newPageId;
            }
          }

          for (const mark of node.marks) {
            if (
              mark.type.name === 'link' &&
              mark.attrs.internal &&
              mark.attrs.href
            ) {
              const match = mark.attrs.href.match(INTERNAL_LINK_REGEX);
              if (match) {
                const slugId = extractPageSlugId(match[5]);
                if (slugId && slugIdMap.has(slugId)) {
                  const mappedPage = slugIdMap.get(slugId);
                  //@ts-ignore
                  mark.attrs.href = mark.attrs.href.replace(
                    slugId,
                    mappedPage.newSlugId,
                  );
                }
              }
            }
          }
        });

        const prosemirrorJson = prosemirrorDoc.toJSON();

        let title = page.title;
        if (isDuplicateInSameSpace && page.id === rootPage.id) {
          const originalTitle = getPageTitle(page.title);
          title = `Copy of ${originalTitle}`;
        }

        return {
          id: pageFromMap.newPageId,
          slugId: pageFromMap.newSlugId,
          title: title,
          icon: page.icon,
          content: prosemirrorJson,
          textContent: jsonToText(prosemirrorJson),
          ydoc: createYdocFromJson(prosemirrorJson),
          position: page.id === rootPage.id ? nextPosition : page.position,
          spaceId: spaceId,
          workspaceId: page.workspaceId,
          creatorId: authUser.id,
          lastUpdatedById: authUser.id,
          parentPageId:
            page.id === rootPage.id
              ? isDuplicateInSameSpace
                ? rootPage.parentPageId
                : null
              : page.parentPageId
                ? pageMap.get(page.parentPageId)?.newPageId
                : null,
        };
      }),
    );

    await executeTx(this.db, async (trx) => {
      await trx.insertInto('pages').values(insertablePages).execute();
      await this.labelRepo.copyLabelsToPages(
        new Map([...pageMap].map(([oldId, entry]) => [oldId, entry.newPageId])),
        trx,
      );
    });

    try {
      await this.transclusionService.insertTransclusionsForPages(
        insertablePages.map((p) => ({
          id: p.id,
          workspaceId: p.workspaceId,
          content: p.content,
        })),
      );
    } catch (err) {
      this.logger.error(
        'Failed to insert transclusions for duplicated pages',
        err,
      );
    }

    try {
      await this.transclusionService.insertReferencesForPages(
        insertablePages.map((p) => ({
          id: p.id,
          workspaceId: p.workspaceId,
          content: p.content,
        })),
      );
    } catch (err) {
      this.logger.error(
        'Failed to insert transclusion references for duplicated pages',
        err,
      );
    }

    const insertedPageIds = insertablePages.map((page) => page.id);
    this.eventEmitter.emit(EventName.PAGE_CREATED, {
      pageIds: insertedPageIds,
      workspaceId: authUser.workspaceId,
    });

    const attachmentsIds = Array.from(attachmentMap.keys());
    if (attachmentsIds.length > 0) {
      const attachments = await this.db
        .selectFrom('attachments')
        .selectAll()
        .where('id', 'in', attachmentsIds)
        .where('workspaceId', '=', rootPage.workspaceId)
        .execute();

      for (const attachment of attachments) {
        try {
          const pageAttachment = attachmentMap.get(attachment.id);

          if (attachment.pageId !== pageAttachment.oldPageId) {
            continue;
          }

          const newAttachmentId = pageAttachment.newAttachmentId;

          const newPageId = pageAttachment.newPageId;

          const newPathFile = attachment.filePath.replace(
            attachment.id,
            newAttachmentId,
          );

          try {
            await this.storageService.copy(attachment.filePath, newPathFile);

            await this.db
              .insertInto('attachments')
              .values({
                id: newAttachmentId,
                type: attachment.type,
                filePath: newPathFile,
                fileName: attachment.fileName,
                fileSize: attachment.fileSize,
                mimeType: attachment.mimeType,
                fileExt: attachment.fileExt,
                creatorId: attachment.creatorId,
                workspaceId: attachment.workspaceId,
                pageId: newPageId,
                spaceId: spaceId,
              })
              .execute();
          } catch (err) {
            this.logger.error(
              { attachmentId: attachment.id, err },
              'Duplicate page: failed to copy attachment',
            );
            // Continue with other attachments even if one fails
          }
        } catch (err) {
          this.logger.error(err);
        }
      }
    }

    const newPageId = pageMap.get(rootPage.id).newPageId;
    const duplicatedPage = await this.pageRepo.findById(newPageId, {
      includeSpace: true,
    });

    const hasChildren = pages.length > 1;
    const childPageIds = insertedPageIds.filter((id) => id !== newPageId);

    return {
      ...duplicatedPage,
      hasChildren,
      childPageIds,
    };
  }

  async movePage(dto: MovePageDto, movedPage: Page) {
    try {
      generateJitteredKeyBetween(dto.position, null);
    } catch (err) {
      throw new BadRequestException('Invalid move position');
    }

    let parentPageId = null;
    if (movedPage.parentPageId === dto.parentPageId) {
      parentPageId = undefined;
    } else {
      if (dto.parentPageId) {
        const parentPage = await this.pageRepo.findById(dto.parentPageId);
        if (
          !parentPage ||
          parentPage.deletedAt ||
          parentPage.spaceId !== movedPage.spaceId
        ) {
          throw new NotFoundException('Parent page not found');
        }
        if (await this.pageRepo.isSelfOrAncestor(parentPage.id, movedPage.id)) {
          throw new BadRequestException(
            'Cannot move a page into itself or its descendants',
          );
        }
        parentPageId = parentPage.id;
      }
    }

    await this.pageRepo.updatePage(
      {
        position: dto.position,
        parentPageId: parentPageId,
      },
      dto.pageId,
    );
    if (parentPageId !== undefined) {
      await this.notifyAccessChange({ spaceId: movedPage.spaceId });
    }
  }

  async getPageBreadCrumbs(childPageId: string, assignedUserId?: string) {
    const ancestors = await this.db
      .withRecursive('page_ancestors', (db) =>
        db
          .selectFrom('pages')
          .select([
            'id',
            'slugId',
            'title',
            'icon',
            'position',
            'parentPageId',
            'spaceId',
            'deletedAt',
          ])
          .where('id', '=', childPageId)
          .where('deletedAt', 'is', null)
          .unionAll((exp) =>
            exp
              .selectFrom('pages as p')
              .select([
                'p.id',
                'p.slugId',
                'p.title',
                'p.icon',
                'p.position',
                'p.parentPageId',
                'p.spaceId',
                'p.deletedAt',
              ])
              .innerJoin('page_ancestors as pa', 'pa.parentPageId', 'p.id')
              .where('p.deletedAt', 'is', null),
          ),
      )
      .selectFrom('page_ancestors')
      .selectAll('page_ancestors')
      .select((eb) =>
        eb
          .exists(
            eb
              .selectFrom('pages as child')
              .select(sql`1`.as('one'))
              .whereRef('child.parentPageId', '=', 'page_ancestors.id')
              .where('child.deletedAt', 'is', null),
          )
          .as('hasChildren'),
      )
      .execute();

    ancestors.reverse();
    if (!assignedUserId) return ancestors;

    const readableIds = new Set(
      await this.pagePermissionRepo.filterAccessiblePageIds({
        pageIds: ancestors.map(({ id }) => id),
        userId: assignedUserId,
      }),
    );
    const readableAncestors = ancestors.filter(({ id }) => readableIds.has(id));
    const parentsWithChildren = new Set(
      await this.pagePermissionRepo.getParentIdsWithAccessibleChildren(
        readableAncestors.map(({ id }) => id),
        assignedUserId,
      ),
    );
    return readableAncestors.map((page) => ({
      ...page,
      parentPageId: readableIds.has(page.parentPageId)
        ? page.parentPageId
        : null,
      hasChildren: parentsWithChildren.has(page.id),
    }));
  }

  private scopedPageListQuery(userId: string) {
    return {
      filter: this.pagePermissionRepo.scopedPageListFilter(userId),
      parentPageId: this.pagePermissionRepo.scopedParentPageId(userId),
    };
  }

  async getRecentSpacePages(
    spaceId: string,
    userId: string,
    pagination: PaginationOptions,
  ): Promise<CursorPaginationResult<Page>> {
    const result = await this.pageRepo.getRecentPagesInSpace(
      spaceId,
      pagination,
      this.scopedPageListQuery(userId),
    );

    if (result.items.length > 0) {
      const pageIds = result.items.map((p) => p.id);
      const accessibleIds =
        await this.pagePermissionRepo.filterAccessiblePageIds({
          pageIds,
          userId,
          spaceId,
        });
      const accessibleSet = new Set(accessibleIds);
      result.items = result.items.filter((p) => accessibleSet.has(p.id));
    }

    return result;
  }

  async getRecentPages(
    userId: string,
    pagination: PaginationOptions,
    allowedSpaceIds?: string[],
  ): Promise<CursorPaginationResult<Page>> {
    const result = await this.pageRepo.getRecentPages(
      userId,
      pagination,
      allowedSpaceIds,
      this.scopedPageListQuery(userId),
    );

    if (result.items.length > 0) {
      const pageIds = result.items.map((p) => p.id);
      const accessibleIds =
        await this.pagePermissionRepo.filterAccessiblePageIds({
          pageIds,
          userId,
        });
      const accessibleSet = new Set(accessibleIds);
      result.items = result.items.filter((p) => accessibleSet.has(p.id));
    }

    return result;
  }

  async getCreatedByPages(
    creatorId: string,
    requestingUserId: string,
    pagination: PaginationOptions,
    spaceId?: string,
  ): Promise<CursorPaginationResult<Page>> {
    const result = await this.pageRepo.getCreatedByPages(
      creatorId,
      requestingUserId,
      pagination,
      spaceId,
      this.scopedPageListQuery(requestingUserId),
    );

    if (result.items.length > 0) {
      const pageIds = result.items.map((p) => p.id);
      const accessibleIds =
        await this.pagePermissionRepo.filterAccessiblePageIds({
          pageIds,
          userId: requestingUserId,
        });
      const accessibleSet = new Set(accessibleIds);
      result.items = result.items.filter((p) => accessibleSet.has(p.id));
    }

    return result;
  }

  async getDeletedSpacePages(
    spaceId: string,
    user: User,
    pagination: PaginationOptions,
  ): Promise<CursorPaginationResult<Page & { canRestore: boolean }>> {
    const result = await this.pageRepo.getDeletedPagesInSpace(
      spaceId,
      user.workspaceId,
      pagination,
    );

    if (user.role === UserRole.OWNER) {
      return {
        ...result,
        items: result.items.map((page) => ({ ...page, canRestore: true })),
      };
    }

    const accessiblePages =
      await this.pagePermissionRepo.filterAccessiblePageIdsWithPermissions(
        result.items.map((page) => page.id),
        user.id,
      );
    const editPermissions = new Map(
      accessiblePages.map(({ id, canEdit }) => [id, canEdit]),
    );
    return {
      ...result,
      items: result.items
        .filter((page) => editPermissions.has(page.id))
        .map((page) => ({
          ...page,
          canRestore: editPermissions.get(page.id) === true,
        })),
    };
  }

  async forceDelete(pageId: string, workspaceId: string): Promise<void> {
    const descendants = await this.db
      .withRecursive('page_descendants', (db) =>
        db
          .selectFrom('pages')
          .select(['id'])
          .where('id', '=', pageId)
          .where('workspaceId', '=', workspaceId)
          .unionAll((exp) =>
            exp
              .selectFrom('pages as p')
              .select(['p.id'])
              .innerJoin('page_descendants as pd', 'pd.id', 'p.parentPageId')
              .where('p.workspaceId', '=', workspaceId),
          ),
      )
      .selectFrom('page_descendants')
      .selectAll()
      .execute();

    const pageIds = descendants.map((d) => d.id);

    for (const id of pageIds) {
      await this.attachmentQueue.add(
        QueueJob.DELETE_PAGE_ATTACHMENTS,
        {
          pageId: id,
        },
        {
          jobId: `delete-page-attachments-${id}`,
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 5000,
          },
        },
      );
    }

    if (pageIds.length > 0) {
      await this.db
        .deleteFrom('pages')
        .where('workspaceId', '=', workspaceId)
        .where('id', 'in', pageIds)
        .execute();
      this.eventEmitter.emit(EventName.PAGE_DELETED, {
        pageIds: pageIds,
        workspaceId,
      });
    }
  }

  async removePage(
    pageId: string,
    userId: string,
    workspaceId: string,
  ): Promise<void> {
    await this.pageRepo.removePage(pageId, userId, workspaceId);
  }

  private async parseProsemirrorContent(
    content: string | object,
    format: ContentFormat,
    options?: NormalizeEditorOptions,
  ): Promise<any> {
    let prosemirrorJson: any;

    switch (format) {
      case 'markdown': {
        const html = await markdownToHtml(content as string);
        prosemirrorJson = htmlToJson(html as string);
        break;
      }
      case 'html': {
        prosemirrorJson = htmlToJson(content as string);
        break;
      }
      case 'json':
      default: {
        prosemirrorJson = content;
        break;
      }
    }

    try {
      prosemirrorJson = normalizeEditorDocument(
        JSON.parse(JSON.stringify(prosemirrorJson)),
        options,
      );
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException('Invalid content format');
    }

    return prosemirrorJson;
  }

  private async filterAccessibleTreePages<
    T extends { id: string; parentPageId: string | null },
  >(
    pages: T[],
    rootPageId: string,
    userId: string,
    spaceId?: string,
  ): Promise<T[]> {
    if (pages.length === 0) return [];

    const pageIds = pages.map((p) => p.id);
    const accessibleIds = await this.pagePermissionRepo.filterAccessiblePageIds(
      {
        pageIds,
        userId,
        spaceId,
      },
    );
    const accessibleSet = new Set(accessibleIds);

    const includedIds = new Set<string>();

    let changed = true;
    while (changed) {
      changed = false;
      for (const page of pages) {
        if (includedIds.has(page.id)) continue;
        if (!accessibleSet.has(page.id)) continue;

        if (page.id === rootPageId) {
          includedIds.add(page.id);
          changed = true;
          continue;
        }

        if (page.parentPageId && includedIds.has(page.parentPageId)) {
          includedIds.add(page.id);
          changed = true;
        }
      }
    }

    return pages.filter((p) => includedIds.has(p.id));
  }
}
