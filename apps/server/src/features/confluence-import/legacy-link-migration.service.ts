import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB } from '@akasha/db/types/kysely.types';
import { InsertableLegacyLinkMapping } from '@akasha/db/types/entity.types';
import { EnvironmentService } from '../../integrations/environment/environment.service';
import { buildPageUrl } from './confluence-page-url';

export type LegacyLinkMigrationInput = {
  workspaceId: string;
  spaceId: string;
  importTaskIds: string[];
  mappings: Array<{
    confluencePageId: string;
    akashaPageId: string;
    title: string;
    spaceKey?: string;
    importTaskId?: string;
  }>;
};

// Each legacy page keeps the import task that actually created it. A space
// imported in several ZIP fragments spans several tasks, so the task has to
// come from the individual mapping rather than from the request as a whole.
export function resolveMappingTaskId(
  mapping: LegacyLinkMigrationInput['mappings'][number],
  importTaskIds: string[],
): string | null {
  const taskId = String(mapping.importTaskId ?? '').trim();
  if (taskId) {
    if (!importTaskIds.includes(taskId)) {
      throw new BadRequestException(
        `Import task ${taskId} of page ${mapping.confluencePageId} is not listed in importTaskIds`,
      );
    }
    return taskId;
  }
  if (importTaskIds.length > 1) {
    throw new BadRequestException(
      `Page ${mapping.confluencePageId} needs importTaskId when the space has several import tasks`,
    );
  }
  return importTaskIds[0] ?? null;
}

@Injectable()
export class LegacyLinkMigrationService {
  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly environmentService: EnvironmentService,
  ) {}

  async migrate(input: LegacyLinkMigrationInput, apply: boolean) {
    if (!Array.isArray(input.mappings))
      throw new Error('mappings must be an array');
    const targetPages = await this.db
      .selectFrom('pages')
      .select(['id', 'slugId'])
      .where('workspaceId', '=', input.workspaceId)
      .where('spaceId', '=', input.spaceId)
      .where('deletedAt', 'is', null)
      .where(
        'id',
        'in',
        input.mappings.map((mapping) => mapping.akashaPageId),
      )
      .execute();
    const pageById = new Map(targetPages.map((page) => [page.id, page]));
    const space = await this.db
      .selectFrom('spaces')
      .select('slug')
      .where('workspaceId', '=', input.workspaceId)
      .where('id', '=', input.spaceId)
      .executeTakeFirstOrThrow();
    const appUrl = this.environmentService.getAppUrl();
    const rows: InsertableLegacyLinkMapping[] = input.mappings.map(
      (mapping) => ({
        workspaceId: input.workspaceId,
        source: 'confluence',
        legacySpaceKey: mapping.spaceKey ?? null,
        legacyPageId: mapping.confluencePageId,
        legacyTitle: mapping.title ?? '',
        legacyPath: `/pages/viewpage.action?pageId=${mapping.confluencePageId}`,
        targetSpaceId: input.spaceId,
        targetPageId: mapping.akashaPageId,
        // Absolute like the URLs written by earlier imports, so callers on the
        // old Confluence host can redirect straight to Akasha.
        targetUrl: pageById.has(mapping.akashaPageId)
          ? buildPageUrl(
              appUrl,
              space.slug,
              pageById.get(mapping.akashaPageId)!.slugId,
            )
          : null,
        importTaskId: resolveMappingTaskId(mapping, input.importTaskIds),
      }),
    );
    if (!apply) return { mode: 'dry-run', count: rows.length };
    await this.db.transaction().execute(async (trx) => {
      if (!rows.length) return;
      await trx
        .insertInto('legacyLinkMappings')
        .values(rows)
        .onConflict((oc) =>
          oc
            .columns(['workspaceId', 'source', 'legacyPageId'])
            .doUpdateSet((eb) => ({
              legacySpaceKey: eb.ref('excluded.legacySpaceKey'),
              legacyTitle: eb.ref('excluded.legacyTitle'),
              legacyPath: eb.ref('excluded.legacyPath'),
              targetSpaceId: eb.ref('excluded.targetSpaceId'),
              targetPageId: eb.ref('excluded.targetPageId'),
              importTaskId: eb.ref('excluded.importTaskId'),
              updatedAt: new Date(),
            })),
        )
        .execute();
    });
    return { mode: 'apply', count: rows.length };
  }
}
