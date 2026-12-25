import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PageRepo } from '@akasha/db/repos/page/page.repo';
import { UserRepo } from '@akasha/db/repos/user/user.repo';
import type { KyselyDB } from '@akasha/db/types/kysely.types';
import { InjectKysely } from 'nestjs-kysely';
import { validate as isUuid } from 'uuid';
import { getAttachmentIds } from '../../common/helpers/prosemirror/utils';
import { PageAccessService } from '../../core/page/page-access/page-access.service';
import { TransclusionService } from '../../core/page/transclusion/transclusion.service';
import { collectReferencesFromPmJson } from '../../core/page/transclusion/utils/transclusion-prosemirror.util';

export type ExportImage = {
  fileName: string;
  filePath: string;
  fileSize: number | string | null;
  mimeType: string | null;
};

@Injectable()
export class PageExportResources {
  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly transclusion: TransclusionService,
    private readonly pageRepo: PageRepo,
    private readonly userRepo: UserRepo,
    private readonly pageAccess: PageAccessService,
  ) {}

  async load(
    content: unknown,
    workspaceId: string,
    userId?: string,
    agentSpaceIds?: string[],
  ) {
    const references = collectReferencesFromPmJson(content);
    const validReferences = references.filter((ref) =>
      isUuid(ref.sourcePageId),
    );
    const allowedSourcePages = agentSpaceIds
      ? await this.getAgentSourcePages(
          validReferences.map((ref) => ref.sourcePageId),
          workspaceId,
          agentSpaceIds,
        )
      : null;
    const visibleReferences = validReferences.filter(
      (ref) => !allowedSourcePages || allowedSourcePages.has(ref.sourcePageId),
    );
    const { items } = userId
      ? await this.transclusion.lookup(visibleReferences, userId, workspaceId)
      : { items: [] };
    const inaccessible = references
      .filter(
        (ref) =>
          !items.some(
            (item) =>
              item.sourcePageId === ref.sourcePageId &&
              item.transclusionId === ref.transclusionId,
          ),
      )
      .map((ref) => ({ ...ref, status: 'no_access' as const }));
    const attachments = await this.getImages(
      [
        content,
        ...items.flatMap((item) => ('content' in item ? [item.content] : [])),
      ],
      workspaceId,
      userId,
      agentSpaceIds,
    );

    return { transclusions: [...items, ...inaccessible], attachments };
  }

  private async getAgentSourcePages(
    ids: string[],
    workspaceId: string,
    spaceIds: string[],
  ) {
    if (ids.length === 0 || spaceIds.length === 0) return new Set<string>();
    const pages = await this.db
      .selectFrom('pages')
      .select('id')
      .where('id', 'in', [...new Set(ids)])
      .where('workspaceId', '=', workspaceId)
      .where('spaceId', 'in', spaceIds)
      .execute();
    return new Set(pages.map((page) => page.id));
  }

  private async getImages(
    documents: unknown[],
    workspaceId: string,
    userId?: string,
    agentSpaceIds?: string[],
  ): Promise<Map<string, ExportImage>> {
    const ids = [...new Set(documents.flatMap(getAttachmentIds))];
    if (!ids.length || !userId || agentSpaceIds?.length === 0) return new Map();

    let query = this.db
      .selectFrom('attachments')
      .select(['id', 'fileName', 'filePath', 'fileSize', 'mimeType', 'pageId'])
      .where('workspaceId', '=', workspaceId)
      .where('id', 'in', ids)
      .where('deletedAt', 'is', null);
    if (agentSpaceIds) {
      query = query.where('spaceId', 'in', agentSpaceIds);
    }
    const attachments = await query.execute();
    const owners = [
      ...new Set(attachments.map((file) => file.pageId).filter(Boolean)),
    ];
    const [viewer, pages] = await Promise.all([
      this.userRepo.findById(userId, workspaceId),
      this.pageRepo.findManyByIds(owners, { workspaceId }),
    ]);
    if (!viewer) return new Map();
    const accessible = new Set<string>();
    for (const page of pages) {
      if (agentSpaceIds && !agentSpaceIds.includes(page.spaceId)) continue;
      try {
        await this.pageAccess.validateCanView(page, viewer);
        accessible.add(page.id);
      } catch (error) {
        if (
          !(
            error instanceof ForbiddenException ||
            error instanceof NotFoundException
          )
        )
          throw error;
      }
    }
    return new Map(
      attachments
        .filter((file) => accessible.has(file.pageId))
        .map((file) => [file.id, file]),
    );
  }
}
