import { HttpException, Injectable, Logger } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { createReadStream, promises as fs, Stats } from 'node:fs';
import * as path from 'node:path';
import { v5, v7 } from 'uuid';
import { FileTask, Page } from '@akasha/db/types/entity.types';
import { Json, JsonObject } from '@akasha/db/types/db';
import { KyselyDB } from '@akasha/db/types/kysely.types';
import { getMimeType, sanitizeFileName } from '../../common/helpers';
import { UserType } from '../../common/auth/user-type';
import { isUserDisabled } from '../../common/helpers/utils';
import { getProsemirrorContent } from '../../common/helpers/prosemirror/utils';
import { AttachmentType } from '../../core/attachment/attachment.constants';
import SpaceAbilityFactory from '../../core/casl/abilities/space-ability.factory';
import {
  SpaceCaslAction,
  SpaceCaslSubject,
} from '../../core/casl/interfaces/space-ability.type';
import { PageAccessService } from '../../core/page/page-access/page-access.service';
import { ImportService } from '../../integrations/import/services/import.service';
import {
  FileImportSource,
  FileTaskStatus,
} from '../../integrations/import/utils/file.utils';
import { StorageService } from '../../integrations/storage/storage.service';
import {
  MAX_CONFLUENCE_XML_BYTES,
  parseConfluenceXml,
  SourceAttachment,
  SourceUser,
} from './confluence-xml';
import {
  ArchivedFile,
  confluenceStorageToHtml,
} from './confluence-storage-html';

const ATTACHMENT_NAMESPACE = 'a3d872cb-f2fc-45c0-9011-dafa5c8ffc34';
type Archive = SourceAttachment & { diskPath: string; file: ArchivedFile };
type Plan = {
  page: Pick<
    Page,
    | 'id'
    | 'slugId'
    | 'spaceId'
    | 'workspaceId'
    | 'lastUpdatedById'
    | 'sourceLastUpdatedByName'
  >;
  revisions: {
    source: ReturnType<typeof parseConfluenceXml>['revisions'][number];
    html: string;
  }[];
  files: Map<string, Archive>;
};

function obj(value: Json | undefined): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}

function resolveUserId(
  source: SourceUser | null,
  usersByEmail: Map<string, string>,
) {
  const email = source?.email ?? source?.name;
  if (!email || !email.includes('@')) return undefined;
  return usersByEmail.get(email.trim().toLowerCase());
}

@Injectable()
export class ConfluenceXmlHistoryService {
  private readonly logger = new Logger(ConfluenceXmlHistoryService.name);

  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly storage: StorageService,
    private readonly importer: ImportService,
    private readonly access: PageAccessService,
    private readonly abilities: SpaceAbilityFactory,
  ) {}

  async process(extractDir: string, task: FileTask, digest: string) {
    const user = await this.db
      .selectFrom('users')
      .selectAll()
      .where('id', '=', task.creatorId)
      .where('workspaceId', '=', task.workspaceId)
      .where('deletedAt', 'is', null)
      .executeTakeFirst();
    if (!user || isUserDisabled(user) || !task.spaceId)
      throw new Error('Confluence XML import is no longer authorized');
    const ability = await this.abilities.createForUser(user, task.spaceId);
    if (ability.cannot(SpaceCaslAction.Manage, SpaceCaslSubject.Settings))
      throw new Error('Only space admins can import Confluence history');
    const metadata = obj(task.metadata);
    const apply = typeof metadata.previewTaskId === 'string';
    let preview: JsonObject = {};
    if (apply) {
      const row = await this.db
        .selectFrom('fileTasks')
        .select('metadata')
        .where('id', '=', metadata.previewTaskId as string)
        .where('creatorId', '=', task.creatorId)
        .where('workspaceId', '=', task.workspaceId)
        .where('spaceId', '=', task.spaceId)
        .where('source', '=', FileImportSource.ConfluenceXml)
        .where('status', '=', FileTaskStatus.Success)
        .where('deletedAt', 'is', null)
        .executeTakeFirst();
      preview = obj(row?.metadata);
      if (
        preview.mode !== 'preview' ||
        preview.digest !== digest ||
        typeof preview.htmlTaskId !== 'string'
      ) {
        throw new Error(
          'The ZIP or preview task has changed; run a new preview',
        );
      }
    }
    const folder = await findXmlFolder(extractDir);
    const xmlPath = path.join(folder, 'entities.xml');
    if ((await fs.stat(xmlPath)).size > MAX_CONFLUENCE_XML_BYTES)
      throw new Error('entities.xml exceeds 256 MiB');
    const source = parseConfluenceXml(await fs.readFile(xmlPath));
    const workspaceUsers = await this.db
      .selectFrom('users')
      .select(['id', 'email'])
      .where('workspaceId', '=', task.workspaceId)
      .where('userType', '=', UserType.NORMAL)
      .where('deletedAt', 'is', null)
      .execute();
    const usersByEmail = new Map(
      workspaceUsers
        .filter((item) => !!item.email?.trim())
        .map((item) => [item.email.trim().toLowerCase(), item.id]),
    );
    let query = this.db
      .selectFrom('fileTasks')
      .select(['id', 'metadata'])
      .where('workspaceId', '=', task.workspaceId)
      .where('spaceId', '=', task.spaceId)
      .where('source', '=', FileImportSource.Confluence)
      .where('type', '=', 'import')
      .where('status', '=', FileTaskStatus.Success)
      .where('deletedAt', 'is', null)
      .orderBy('id', 'desc');
    if (apply) query = query.where('id', '=', preview.htmlTaskId as string);
    const htmlTasks = await query.execute();
    const binding = chooseHtmlBinding(htmlTasks, source);
    if (!binding)
      throw new Error(
        'No matching Confluence HTML import found in this space. Import HTML first.',
      );
    const pageRows = await this.db
      .selectFrom('pages')
      .select([
        'id',
        'slugId',
        'spaceId',
        'workspaceId',
        'lastUpdatedById',
        'sourceLastUpdatedByName',
      ])
      .where('id', 'in', [...binding.ids.values()])
      .where('spaceId', '=', task.spaceId)
      .where('workspaceId', '=', task.workspaceId)
      .where('deletedAt', 'is', null)
      .execute();
    const pagesById = new Map(pageRows.map((page) => [page.id, page]));
    const plans = new Map<string, Plan>();
    let restrictedPages = 0;
    for (const [sourceId, targetId] of binding.ids) {
      const page = pagesById.get(targetId);
      if (!page) continue;
      try {
        await this.access.validateCanEdit(page, user);
      } catch (err) {
        if (
          !(err instanceof HttpException) ||
          ![403, 404].includes(err.getStatus())
        )
          throw err;
        restrictedPages++;
        continue;
      }
      plans.set(sourceId, { page, revisions: [], files: new Map() });
    }
    if (!plans.size)
      throw new Error('No matching editable pages found for Confluence XML');

    const report = {
      sourcePages: source.pageIds.size,
      matchedPages: plans.size,
      restrictedPages,
      unmatchedPageIds: [...source.pageIds]
        .filter((id) => !plans.has(id))
        .slice(0, 50),
      missingBodies: 0,
      draftsSkipped: source.drafts,
      deletedAttachmentsSkipped: source.excludedAttachments,
      missingFiles: 0,
      unresolvedReferences: 0,
      pageVersions: 0,
      attachmentVersions: 0,
      snapshotFiles: 0,
      insertedVersions: 0,
      insertedFiles: 0,
    };
    const byName = new Map<
      string,
      { source: SourceAttachment; archive?: Archive }[]
    >();
    for (const item of source.attachments) {
      const plan = plans.get(item.pageId);
      if (!plan) continue;
      const diskPath = path.join(folder, item.relativePath);
      const stat = await optionalStat(diskPath);
      const safeName =
        sanitizeFileName(item.fileName, { preserveSpaces: true }) ||
        'attachment';
      const id = v5(
        `${plan.page.id}/${source.spaceId}/${item.relativePath}`,
        ATTACHMENT_NAMESPACE,
      );
      const file = {
        id,
        name: safeName,
        url: `/api/files/${id}/${encodeURIComponent(safeName)}`,
        mime: getMimeType(safeName),
        size: stat?.size ?? 0,
      };
      const archive = stat?.isFile() ? { ...item, diskPath, file } : undefined;
      const key = `${item.pageId}/${item.fileName}`;
      const candidates = byName.get(key) ?? [];
      candidates.push({ source: item, archive });
      byName.set(key, candidates);
      if (item.historical) {
        if (archive) plan.files.set(id, archive);
        else report.missingFiles++;
      }
    }
    for (const revision of source.revisions) {
      const plan = plans.get(revision.pageId);
      if (!plan) continue;
      if (revision.body === undefined) {
        report.missingBodies++;
        continue;
      }
      const html = confluenceStorageToHtml(
        revision.body,
        (name, version, samePage) => {
          const candidates = samePage
            ? (byName.get(`${revision.pageId}/${name}`) ?? [])
            : [];
          const matches =
            version === undefined
              ? candidates
              : candidates.filter((x) => String(x.source.version) === version);
          const archive =
            matches.length === 1 &&
            (version !== undefined || matches[0].source.canResolveByName)
              ? matches[0].archive
              : undefined;
          if (!archive) {
            report.unresolvedReferences++;
            return undefined;
          }
          plan.files.set(archive.file.id, archive);
          return archive.file;
        },
      );
      plan.revisions.push({ source: revision, html });
      report.pageVersions++;
    }
    for (const plan of plans.values()) {
      for (const item of plan.files.values()) {
        if (item.historical) report.attachmentVersions++;
        else report.snapshotFiles++;
      }
    }
    const bindingHash = v5(
      JSON.stringify([...plans].map(([id, p]) => [id, p.page.id]).sort()),
      ATTACHMENT_NAMESPACE,
    );
    if (apply) {
      // Apply cannot quietly change the set of page bindings/permissions approved in preview.
      if (preview.bindingHash !== bindingHash)
        throw new Error('The target pages changed; run a new preview');
      for (const plan of plans.values()) {
        if (!plan.revisions.length && !plan.files.size) continue;
        const inserted = await this.applyPage(
          plan,
          source.spaceId,
          user.id,
          usersByEmail,
        );
        report.insertedVersions += inserted.versions;
        report.insertedFiles += inserted.files;
      }
    }
    await this.db
      .updateTable('fileTasks')
      .set({
        metadata: {
          mode: apply ? 'apply' : 'preview',
          digest,
          htmlTaskId: binding.id,
          bindingHash,
          report,
        },
      })
      .where('id', '=', task.id)
      .execute();
  }

  private async applyPage(
    plan: Plan,
    sourceSpaceId: string,
    importerId: string,
    usersByEmail: Map<string, string>,
  ) {
    const page = plan.page;
    const uploads: string[] = [];
    try {
      return await this.db.transaction().execute(async (trx) => {
        const locked = await trx
          .selectFrom('pages')
          .select('id')
          .where('id', '=', page.id)
          .where('spaceId', '=', page.spaceId)
          .where('workspaceId', '=', page.workspaceId)
          .where('deletedAt', 'is', null)
          .forUpdate()
          .executeTakeFirst();
        if (!locked)
          throw new Error('The target page was moved or deleted during import');
        let files = 0;
        let versions = 0;
        const fileIds = [...plan.files.keys()];
        const existingFiles = new Set(
          fileIds.length
            ? (
                await trx
                  .selectFrom('attachments')
                  .select('id')
                  .where('id', 'in', fileIds)
                  .where('pageId', '=', page.id)
                  .where('confluenceVersion', 'is not', null)
                  .execute()
              ).map((x) => x.id)
            : [],
        );
        for (const {
          file,
          diskPath,
          date,
          version,
          creator,
        } of plan.files.values()) {
          if (existingFiles.has(file.id)) continue;
          const filePath = `${page.workspaceId}/files/${file.id}/${v7()}/${file.name}`;
          uploads.push(filePath);
          await this.storage.uploadStream(filePath, createReadStream(diskPath));
          await trx
            .insertInto('attachments')
            .values({
              id: file.id,
              filePath,
              fileName: file.name,
              fileExt: path.extname(file.name).toLowerCase(),
              fileSize: file.size,
              mimeType: file.mime,
              type: AttachmentType.File,
              creatorId: resolveUserId(creator, usersByEmail) ?? importerId,
              pageId: page.id,
              spaceId: page.spaceId,
              workspaceId: page.workspaceId,
              createdAt: date,
              updatedAt: date,
              confluenceVersion: version,
            })
            .execute();
          files++;
        }
        const saved = new Set(
          (
            await trx
              .selectFrom('pageHistory')
              .select('confluenceHistoryKey')
              .where('pageId', '=', page.id)
              .where('confluenceHistoryKey', 'is not', null)
              .execute()
          ).map((x) => x.confluenceHistoryKey),
        );
        for (const { source, html } of plan.revisions) {
          const key = `${sourceSpaceId}/${source.objectId}`;
          const modifierId = resolveUserId(source.modifier, usersByEmail);
          const author = {
            lastUpdatedById: modifierId ?? null,
            sourceLastUpdatedByName: modifierId
              ? null
              : source.modifier?.name?.trim() || null,
          };
          if (saved.has(key)) {
            await trx
              .updateTable('pageHistory')
              .set(author)
              .where('pageId', '=', page.id)
              .where('confluenceHistoryKey', '=', key)
              .execute();
            continue;
          }
          const content = getProsemirrorContent(
            await this.importer.processHTML(html),
          );
          await trx
            .insertInto('pageHistory')
            .values({
              // Timeline already paginates by UUIDv7; use the source time and version as tie-breaker.
              id: v7({ msecs: source.date.getTime(), seq: source.version }),
              confluenceHistoryKey: key,
              pageId: page.id,
              slugId: page.slugId,
              title: source.title,
              version: source.version,
              content,
              ...author,
              spaceId: page.spaceId,
              workspaceId: page.workspaceId,
              createdAt: source.date,
            })
            .execute();
          versions++;
        }
        return { files, versions };
      });
    } catch (err) {
      for (const file of uploads) {
        try {
          await this.storage.delete(file);
        } catch (cleanupErr) {
          this.logger.warn(
            { err: cleanupErr },
            'Failed to clean up an uncommitted historical attachment',
          );
        }
      }
      throw err;
    }
  }
}

export function chooseHtmlBinding(
  tasks: { id: string; metadata: Json }[],
  source: Pick<
    ReturnType<typeof parseConfluenceXml>,
    'spaceId' | 'spaceKey' | 'pageIds'
  >,
) {
  for (const task of tasks) {
    const meta = obj(task.metadata);
    const knownSpace = obj(meta.confluence);
    if (knownSpace.spaceId && knownSpace.spaceId !== source.spaceId) continue;
    if (knownSpace.spaceKey && knownSpace.spaceKey !== source.spaceKey)
      continue;
    const rows = Array.isArray(meta.pageMappings)
      ? meta.pageMappings.map(obj)
      : [];
    if (
      !rows.some((row) => row.spaceKey === source.spaceKey) &&
      knownSpace.spaceKey !== source.spaceKey
    )
      continue;
    const ids = new Map<string, string>();
    for (const row of rows) {
      if (row.spaceKey && row.spaceKey !== source.spaceKey) continue;
      if (
        typeof row.confluencePageId === 'string' &&
        typeof row.akashaPageId === 'string' &&
        source.pageIds.has(row.confluencePageId)
      ) {
        ids.set(row.confluencePageId, row.akashaPageId);
      }
    }
    if (ids.size) return { id: task.id, ids };
  }
  return undefined;
}

async function findXmlFolder(root: string) {
  const children = await fs.readdir(root, { withFileTypes: true });
  const matches = children.some((x) => x.name === 'entities.xml' && x.isFile())
    ? [root]
    : [];
  for (const entry of children) {
    if (!entry.isDirectory() || entry.name === '__MACOSX') continue;
    const dir = path.join(root, entry.name);
    if ((await optionalStat(path.join(dir, 'entities.xml')))?.isFile())
      matches.push(dir);
  }
  if (matches.length !== 1)
    throw new Error(
      'The ZIP must contain exactly one entities.xml from a Confluence XML space export',
    );
  return matches[0];
}

async function optionalStat(file: string): Promise<Stats | undefined> {
  try {
    return await fs.stat(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    return undefined;
  }
}
