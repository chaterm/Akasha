import { HttpException, Injectable, Logger } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { createHash } from 'node:crypto';
import { createReadStream, promises as fs, Stats } from 'node:fs';
import * as path from 'node:path';
import { v5, v7 } from 'uuid';
import { Attachment, FileTask, Page } from '@akasha/db/types/entity.types';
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
import { importedAttachmentName } from '../../integrations/import/utils/import.utils';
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
  hasLeakedConfluenceMarkup,
  repairHistoricalEntities,
} from './confluence-storage-html';

const ATTACHMENT_NAMESPACE = 'a3d872cb-f2fc-45c0-9011-dafa5c8ffc34';
type Archive = SourceAttachment & { diskPath: string; file: ArchivedFile };
type CurrentFile = Pick<
  Attachment,
  'id' | 'fileName' | 'filePath' | 'fileSize' | 'mimeType'
>;
type Candidate = {
  source: SourceAttachment;
  current?: ArchivedFile;
  archive?: Archive;
};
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
    historyOnlyIds: Set<string>;
    lists: string[][];
  }[];
  archives: Map<string, Archive>;
  byName: Map<string, Candidate[]>;
  byAttachment: Map<string, Candidate[]>;
  current: CurrentFile[];
};

// A file can occur both inline and in one or more lists. Checking just the
// set of attachment IDs misses an absent list, a stale row or a missing date.
function snapshotNeedsRepair(
  content: Json,
  revision: Plan['revisions'][number],
) {
  const inline = new Set<string>();
  const lists: string[][] = [];
  function visit(value: Json) {
    const node = obj(value);
    if (node.type === 'fileList') {
      const rows = Array.isArray(node.content) ? node.content : [];
      lists.push(
        rows.map((row) => {
          const attrs = obj(obj(row).attrs);
          return `${attrs.attachmentId}/${attrs.modifiedAt}`;
        }),
      );
      return;
    }
    const fileId = obj(node.attrs).attachmentId;
    if (typeof fileId === 'string') inline.add(fileId);
    if (Array.isArray(node.content)) node.content.forEach(visit);
  }
  visit(content);
  return (
    lists.length !== revision.lists.length ||
    lists.some(
      (list, i) =>
        list.length !== revision.lists[i].length ||
        list.some((row, j) => row !== revision.lists[i][j]),
    ) ||
    [...revision.historyOnlyIds].some((id) => !inline.has(id)) ||
    (revision.source.body.includes('<![CDATA[') &&
      hasLeakedConfluenceMarkup(content))
  );
}

async function fileDigest(stream: AsyncIterable<Buffer>) {
  const hash = createHash('sha256');
  for await (const chunk of stream) hash.update(chunk);
  return hash.digest('hex');
}

// HTML imports normalize whitespace and extension case. A name and size
// match alone cannot establish that an existing file has the right bytes.
async function matchCurrentFile(
  storage: StorageService,
  files: CurrentFile[],
  diskPath: string,
  name: string,
  size: number,
): Promise<ArchivedFile | undefined> {
  const htmlName = importedAttachmentName(name);
  const candidates = files.filter(
    (f) =>
      (f.fileName === name || f.fileName === htmlName) &&
      f.fileSize != null &&
      Number(f.fileSize) === size,
  );
  if (!candidates.length) return;
  const digest = await fileDigest(createReadStream(diskPath));
  for (const candidate of candidates) {
    try {
      const stream = await storage.readStream(candidate.filePath);
      if ((await fileDigest(stream)) !== digest) continue;
    } catch (error) {
      if (!(await storage.exists(candidate.filePath))) continue;
      throw error;
    }
    return {
      id: candidate.id,
      url: `/api/files/${candidate.id}/${encodeURIComponent(candidate.fileName)}`,
      name,
      mime: candidate.mimeType || getMimeType(name),
      size,
    };
  }
}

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
      plans.set(sourceId, {
        page,
        revisions: [],
        archives: new Map(),
        byName: new Map(),
        byAttachment: new Map(),
        current: [],
      });
    }
    if (!plans.size)
      throw new Error('No matching editable pages found for Confluence XML');

    const byPage = new Map(
      [...plans.values()].map((plan) => [plan.page.id, plan]),
    );
    const currentFiles = await this.db
      .selectFrom('attachments')
      .select(['id', 'pageId', 'fileName', 'fileSize', 'filePath', 'mimeType'])
      .where('workspaceId', '=', task.workspaceId)
      .where('spaceId', '=', task.spaceId)
      .where('pageId', 'in', [...byPage.keys()])
      .where('type', '=', AttachmentType.File)
      .where('deletedAt', 'is', null)
      .where('archivedAt', 'is', null)
      .where('confluenceVersion', 'is', null)
      .orderBy('id')
      .execute();
    for (const file of currentFiles)
      byPage.get(file.pageId)?.current.push(file);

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
      pendingAttachmentVersions: 0,
      currentAttachments: 0,
      historyOnlyAttachments: 0,
      snapshotFiles: 0,
      insertedVersions: 0,
      insertedFiles: 0,
    };
    const reused = new Set<string>();
    for (const item of source.attachments) {
      const plan = plans.get(item.pageId);
      if (!plan) continue;
      const diskPath = path.join(folder, item.relativePath);
      const stat = await optionalStat(diskPath);
      const safeName =
        sanitizeFileName(item.fileName, { preserveSpaces: true }) ||
        'attachment';
      const candidate: Candidate = { source: item };
      const candidates = plan.byName.get(item.fileName) ?? [];
      candidates.push(candidate);
      plan.byName.set(item.fileName, candidates);
      const versions = plan.byAttachment.get(item.mainId) ?? [];
      versions.push(candidate);
      plan.byAttachment.set(item.mainId, versions);
      if (!item.historical) report.currentAttachments++;
      if (!stat?.isFile()) {
        report.missingFiles++;
        continue;
      }
      if (!item.historical) {
        candidate.current = await matchCurrentFile(
          this.storage,
          plan.current,
          diskPath,
          safeName,
          stat.size,
        );
        if (candidate.current) continue;
      }
      const id = v5(
        `${plan.page.id}/${source.spaceId}/${item.relativePath}`,
        ATTACHMENT_NAMESPACE,
      );
      const file = {
        id,
        name: safeName,
        url: `/api/files/${id}/${encodeURIComponent(safeName)}`,
        mime: getMimeType(safeName),
        size: stat.size,
      };
      candidate.archive = { ...item, diskPath, file };
      // Old versions are always archived. A current XML file absent from the
      // HTML import is archived only if a revision actually references it.
      if (item.historical) {
        plan.archives.set(id, candidate.archive);
        report.attachmentVersions++;
      }
    }
    for (const plan of plans.values()) {
      for (const candidates of plan.byAttachment.values()) {
        candidates.sort(
          (a, b) =>
            b.source.date.getTime() - a.source.date.getTime() ||
            b.source.version - a.source.version,
        );
      }
    }
    for (const revision of source.revisions) {
      const plan = plans.get(revision.pageId);
      if (!plan) continue;
      if (revision.body === undefined) {
        report.missingBodies++;
        continue;
      }
      const historyOnlyIds = new Set<string>();
      const lists: string[][] = [];
      const resolveFile = ({ current, archive }: Candidate) => {
        if (current) {
          reused.add(current.id);
          return current;
        }
        if (!archive) return undefined;
        plan.archives.set(archive.file.id, archive);
        return archive.file;
      };
      const html = confluenceStorageToHtml(
        revision.body,
        Object.assign(
          (name: string, version?: string, samePage?: boolean) => {
            const candidates = samePage ? (plan.byName.get(name) ?? []) : [];
            const matches =
              version === undefined
                ? candidates
                : candidates.filter(
                    (x) => String(x.source.version) === version,
                  );
            const match =
              matches.length === 1 &&
              (version !== undefined || matches[0].source.canResolveByName)
                ? matches[0]
                : undefined;
            const file = match && resolveFile(match);
            if (file && match.archive && !match.source.historical)
              historyOnlyIds.add(file.id);
            if (!file) report.unresolvedReferences++;
            return file;
          },
          {
            list: () => {
              const files: ArchivedFile[] = [];
              for (const candidates of plan.byAttachment.values()) {
                const latest = candidates.find(
                  (c) => c.source.date <= revision.date,
                );
                if (!latest) continue;
                const file = resolveFile(latest);
                if (file)
                  files.push({
                    ...file,
                    modifiedAt: latest.source.date.toISOString().slice(0, 10),
                  });
              }
              lists.push(files.map((file) => `${file.id}/${file.modifiedAt}`));
              return files;
            },
          },
        ),
      );
      plan.revisions.push({ source: revision, html, historyOnlyIds, lists });
      report.pageVersions++;
    }
    report.snapshotFiles = reused.size;
    const archivedRows = await this.db
      .selectFrom('attachments')
      .select(['id', 'pageId'])
      .where('workspaceId', '=', task.workspaceId)
      .where('spaceId', '=', task.spaceId)
      .where('pageId', 'in', [...byPage.keys()])
      .where('confluenceVersion', 'is not', null)
      .execute();
    const archived = new Map(archivedRows.map((row) => [row.id, row.pageId]));
    for (const plan of plans.values()) {
      for (const [id, archive] of plan.archives) {
        if (!archive.historical) report.historyOnlyAttachments++;
        if (archived.get(id) !== plan.page.id)
          report.pendingAttachmentVersions++;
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
        if (!plan.revisions.length && !plan.archives.size) continue;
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
        const fileIds = [...plan.archives.keys()];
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
        } of plan.archives.values()) {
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
        for (const revision of plan.revisions) {
          const { source, html } = revision;
          const key = `${sourceSpaceId}/${source.objectId}`;
          const modifierId = resolveUserId(source.modifier, usersByEmail);
          const author = {
            lastUpdatedById: modifierId ?? null,
            sourceLastUpdatedByName: modifierId
              ? null
              : source.modifier?.name?.trim() || null,
          };
          if (saved.has(key)) {
            const update = trx
              .updateTable('pageHistory')
              .set(author)
              .where('pageId', '=', page.id)
              .where('confluenceHistoryKey', '=', key);
            const { id, content } = await update
              .returning(['id', 'content'])
              .executeTakeFirstOrThrow();
            // Earlier imports skipped files that were only used in history.
            // Retain the original node IDs when the snapshot is already complete.
            const rebuild = snapshotNeedsRepair(content, revision);
            if (!rebuild && !repairHistoricalEntities(content)) continue;
            const repaired = rebuild
              ? getProsemirrorContent(await this.importer.processHTML(html))
              : content;
            await trx
              .updateTable('pageHistory')
              .set({ content: repaired })
              .where('id', '=', id)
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
