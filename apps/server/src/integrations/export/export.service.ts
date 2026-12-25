import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { jsonToHtml, jsonToNode } from '../../collaboration/collaboration.util';
import { ExportFormat, PdfLayout } from './dto/export-dto';
import { Page } from '@akasha/db/types/entity.types';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB } from '@akasha/db/types/kysely.types';
import * as JSZip from 'jszip';
import { StorageService } from '../storage/storage.service';
import {
  buildTree,
  computeLocalPath,
  getExportExtension,
  getPageTitle,
  PageExportTree,
  replaceInternalLinks,
  updateAttachmentUrlsToLocalPaths,
} from './utils';
import {
  ExportMetadata,
  ExportPageMetadata,
} from '../../common/helpers/types/export-metadata.types';
import { PageRepo } from '@akasha/db/repos/page/page.repo';
import { PagePermissionRepo } from '@akasha/db/repos/page/page-permission.repo';
import { Node } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import slugify from '@sindresorhus/slugify';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const packageJson = require('../../../package.json');
import { DomainService } from '../environment/domain.service';
import {
  getAttachmentIds,
  getProsemirrorContent,
} from '../../common/helpers/prosemirror/utils';
import { htmlToMarkdown } from '@docmost/editor-ext';
import { ErrorCode, errorBody } from '../../common/errors/error-codes';
import { PagePdfRenderer } from './render-page-pdf';
import { PageDocxRenderer } from './render-page-docx';

type AllowedAttachment = { id: string; fileName: string; filePath: string };

@Injectable()
export class ExportService {
  private readonly logger = new Logger(ExportService.name);

  constructor(
    private readonly pageRepo: PageRepo,
    private readonly pagePermissionRepo: PagePermissionRepo,
    @InjectKysely() private readonly db: KyselyDB,
    private readonly storageService: StorageService,
    private readonly pdfRenderer: PagePdfRenderer,
    private readonly docxRenderer: PageDocxRenderer,
    private readonly domainService: DomainService,
  ) {}

  async exportPage(format: string, page: Page, singlePage?: boolean) {
    const titleNode = {
      type: 'heading',
      attrs: { level: 1 },
      content: [{ type: 'text', text: getPageTitle(page.title) }],
    };

    let prosemirrorJson: any;

    if (singlePage) {
      const baseUrl = await this.getWorkspaceBaseUrl(page.workspaceId);
      prosemirrorJson = await this.turnPageMentionsToLinks(
        getProsemirrorContent(page.content),
        page.workspaceId,
        baseUrl,
      );
    } else {
      prosemirrorJson = getProsemirrorContent(page.content);
    }

    const pageHtml = jsonToHtml(
      page.title
        ? {
            ...prosemirrorJson,
            content: [titleNode, ...(prosemirrorJson.content ?? [])],
          }
        : prosemirrorJson,
    );

    if (format === ExportFormat.HTML) {
      return `<!DOCTYPE html>
      <html lang="zh-CN">
        <head>
         <meta charset="utf-8" />
         <meta name="viewport" content="width=device-width, initial-scale=1" />
         <title>${getPageTitle(page.title).replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</title>
         <style>
           body { margin: 0; padding: 24px; color: #212529; background: #fff; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; line-height: 1.5; }
           .tableWrapper { margin: 1rem 0; max-width: 100%; overflow-x: auto; }
           .tableWrapper table { width: 100%; min-width: 0; border-collapse: collapse; table-layout: fixed; }
           .tableWrapper th, .tableWrapper td { box-sizing: border-box; min-width: 1em; padding: 6px 8px; border: 1px solid #ced4da; vertical-align: top; overflow-wrap: anywhere; word-break: break-word; }
           .tableWrapper th { background: #f1f3f5; font-weight: 600; text-align: left; }
           .tableWrapper p { margin: 0; }
           .tableWrapper p + p { margin-top: 0.75rem; }
           img, video { max-width: 100%; }
         </style>
        </head>
        <body>${pageHtml}</body>
      </html>`;
    }

    if (format === ExportFormat.Markdown) {
      const newPageHtml = pageHtml.replace(
        /<colgroup[^>]*>[\s\S]*?<\/colgroup>/gim,
        '',
      );
      return htmlToMarkdown(newPageHtml);
    }

    return;
  }

  private renderDocument(
    format: ExportFormat.PDF | ExportFormat.Word,
    page: Page,
    content: unknown,
    baseUrl: string,
    userId?: string,
    agentSpaceIds?: string[],
    pdfLayout?: PdfLayout,
  ) {
    return format === ExportFormat.PDF
      ? this.pdfRenderer.render(
          page,
          content,
          baseUrl,
          userId,
          agentSpaceIds,
          pdfLayout,
        )
      : this.docxRenderer.render(page, content, baseUrl, userId, agentSpaceIds);
  }

  async exportPages(
    rootPage: Page,
    format: ExportFormat,
    includeAttachments: boolean,
    includeChildren: boolean,
    userId: string,
    agentSpaceIds?: string[],
    pdfLayout?: PdfLayout,
  ) {
    const pages = includeChildren
      ? ((await this.pageRepo.getPageAndDescendants(rootPage.id, {
          includeContent: true,
        })) as Page[])
      : [rootPage];

    if (pages.length === 0) {
      throw new BadRequestException(
        errorBody(ErrorCode.EXPORT_NO_PAGES, 'No pages to export'),
      );
    }

    const visiblePages = await this.filterPagesForExport(
      pages,
      rootPage.id,
      userId,
      rootPage.spaceId,
    );
    if (visiblePages.length === 0) {
      throw new BadRequestException(
        errorBody(ErrorCode.EXPORT_NO_PAGES, 'No accessible pages to export'),
      );
    }

    const parentPageIndex = visiblePages.findIndex(
      (page) => page.id === rootPage.id,
    );

    if (parentPageIndex === -1) {
      throw new BadRequestException('Root page is not accessible');
    }

    const page = visiblePages[parentPageIndex];
    if (visiblePages.length === 1 && !includeAttachments) {
      if (format === ExportFormat.PDF || format === ExportFormat.Word) {
        const baseUrl = await this.getWorkspaceBaseUrl(page.workspaceId);
        const content = await this.turnPageMentionsToLinks(
          getProsemirrorContent(page.content),
          page.workspaceId,
          baseUrl,
          userId,
        );
        const document = await this.renderDocument(
          format,
          page,
          content,
          baseUrl,
          userId,
          agentSpaceIds,
          pdfLayout,
        );
        return { type: 'file' as const, content: document };
      }

      const pageContent = await this.exportPage(format, page, true);
      return { type: 'file' as const, content: pageContent };
    }

    visiblePages[parentPageIndex] = { ...page, parentPageId: null };
    const stream = await this.createArchive(
      buildTree(visiblePages),
      format,
      includeAttachments,
      await this.getWorkspaceBaseUrl(page.workspaceId),
      userId,
      false,
      agentSpaceIds,
      pdfLayout,
    );

    return { type: 'zip' as const, stream };
  }

  async exportSpace(
    spaceId: string,
    format: string,
    userId?: string,
    ignorePermissions = false,
  ) {
    const includeAttachments = true;

    const space = await this.db
      .selectFrom('spaces')
      .select(['id', 'name'])
      .where('id', '=', spaceId)
      .executeTakeFirst();

    if (!space) {
      throw new NotFoundException('Space not found');
    }

    let pages = await this.db
      .selectFrom('pages')
      .select([
        'pages.id',
        'pages.slugId',
        'pages.title',
        'pages.icon',
        'pages.position',
        'pages.content',
        'pages.parentPageId',
        'pages.spaceId',
        'pages.workspaceId',
        'pages.createdAt',
        'pages.updatedAt',
      ])
      .where('spaceId', '=', spaceId)
      .where('deletedAt', 'is', null)
      .execute();

    if (!ignorePermissions && userId) {
      pages = await this.filterPagesForExport(
        pages as Page[],
        null,
        userId,
        spaceId,
      );
      if (pages.length === 0) {
        throw new BadRequestException(
          errorBody(ErrorCode.EXPORT_NO_PAGES, 'No accessible pages to export'),
        );
      }
    }

    const tree = buildTree(pages as Page[]);

    const baseUrl = await this.getWorkspaceBaseUrl(pages[0].workspaceId);
    const fileStream = await this.createArchive(
      tree,
      format,
      includeAttachments,
      baseUrl,
      userId,
      ignorePermissions,
    );

    const fileName = `${space.name}-space-export.zip`;
    return {
      fileStream,
      fileName,
      spaceName: space.name,
    };
  }

  private async createArchive(
    tree: PageExportTree,
    format: string,
    includeAttachments: boolean,
    baseUrl: string,
    userId?: string,
    ignorePermissions = false,
    agentSpaceIds?: string[],
    pdfLayout?: PdfLayout,
  ) {
    const zip = new JSZip();
    const slugIdToPath: Record<string, string> = {};
    const pageIdToFilePath: Record<string, string> = {};
    const pagesMetadata: Record<string, ExportPageMetadata> = {};

    computeLocalPath(tree, format, null, '', slugIdToPath);

    const isDocument =
      format === ExportFormat.PDF || format === ExportFormat.Word;
    const allowedAttachments = includeAttachments
      ? await this.resolveAccessibleAttachments(tree, userId, ignorePermissions)
      : new Map<string, AllowedAttachment>();

    const stack: { folder: JSZip; parentPageId: string | null }[] = [
      { folder: zip, parentPageId: null },
    ];

    while (stack.length > 0) {
      const { folder, parentPageId } = stack.pop();
      const children = tree[parentPageId] || [];

      for (const page of children) {
        const childPages = tree[page.id] || [];

        const prosemirrorJson = await this.turnPageMentionsToLinks(
          getProsemirrorContent(page.content),
          page.workspaceId,
          baseUrl,
          userId,
          ignorePermissions,
        );

        const currentPagePath = slugIdToPath[page.slugId];

        let updatedJsonContent = isDocument
          ? prosemirrorJson
          : replaceInternalLinks(
              prosemirrorJson,
              slugIdToPath,
              currentPagePath,
              baseUrl,
            );

        if (includeAttachments) {
          await this.zipAttachments(
            updatedJsonContent,
            folder,
            allowedAttachments,
          );
          if (!isDocument) {
            updatedJsonContent =
              updateAttachmentUrlsToLocalPaths(updatedJsonContent);
          }
        }

        const pageTitle = getPageTitle(page.title);
        const pageExportContent = isDocument
          ? await this.renderDocument(
              format,
              page,
              updatedJsonContent,
              baseUrl,
              userId,
              agentSpaceIds,
              pdfLayout,
            )
          : await this.exportPage(format, {
              ...page,
              content: updatedJsonContent,
            });

        folder.file(
          `${pageTitle}${getExportExtension(format)}`,
          pageExportContent,
        );

        pageIdToFilePath[page.id] = currentPagePath;

        const parentPath = parentPageId ? pageIdToFilePath[parentPageId] : null;
        pagesMetadata[currentPagePath] = {
          pageId: page.id,
          slugId: page.slugId,
          icon: page.icon ?? null,
          position: page.position,
          parentPath,
          createdAt: page.createdAt?.toISOString() ?? new Date().toISOString(),
          updatedAt: page.updatedAt?.toISOString() ?? new Date().toISOString(),
        };

        if (childPages.length > 0) {
          const pageFolder = folder.folder(pageTitle);
          stack.push({ folder: pageFolder, parentPageId: page.id });
        }
      }
    }

    const metadata: ExportMetadata = {
      exportedAt: new Date().toISOString(),
      source: 'akasha',
      version: packageJson.version,
      pages: pagesMetadata,
    };

    zip.file('akasha-metadata.json', JSON.stringify(metadata, null, 2));
    return zip.generateNodeStream({
      type: 'nodebuffer',
      streamFiles: true,
      compression: 'DEFLATE',
    });
  }

  async zipAttachments(
    prosemirrorJson: any,
    zip: JSZip,
    allowed: Map<string, AllowedAttachment>,
  ) {
    const attachmentIds = getAttachmentIds(prosemirrorJson);

    await Promise.all(
      attachmentIds.map(async (id) => {
        const attachment = allowed.get(id);
        if (!attachment) return;
        try {
          const fileBuffer = await this.storageService.read(
            attachment.filePath,
          );
          const filePath = `/files/${attachment.id}/${attachment.fileName}`;
          zip.file(filePath, fileBuffer);
        } catch (err) {
          this.logger.debug(
            { attachmentId: attachment.id, err },
            'Attachment export error',
          );
        }
      }),
    );
  }

  private async resolveAccessibleAttachments(
    tree: PageExportTree,
    userId: string | undefined,
    ignorePermissions: boolean,
  ): Promise<Map<string, AllowedAttachment>> {
    const allAttachmentIds = new Set<string>();
    let spaceId: string | undefined;
    for (const siblings of Object.values(tree)) {
      for (const page of siblings) {
        if (!spaceId) spaceId = page.spaceId;
        for (const id of getAttachmentIds(
          getProsemirrorContent(page.content),
        )) {
          allAttachmentIds.add(id);
        }
      }
    }

    if (allAttachmentIds.size === 0 || !spaceId) {
      return new Map();
    }

    const attachments = await this.db
      .selectFrom('attachments')
      .select(['id', 'fileName', 'filePath', 'pageId'])
      .where('id', 'in', [...allAttachmentIds])
      .where('spaceId', '=', spaceId)
      .where('deletedAt', 'is', null)
      .execute();

    let visible = attachments;
    if (!ignorePermissions && userId) {
      const ownerPageIds = [
        ...new Set(
          attachments.map((a) => a.pageId).filter((id): id is string => !!id),
        ),
      ];
      const accessible = ownerPageIds.length
        ? await this.pagePermissionRepo.filterAccessiblePageIds({
            pageIds: ownerPageIds,
            userId,
            spaceId,
          })
        : [];
      const accessibleSet = new Set(accessible);
      visible = attachments.filter(
        (a) => a.pageId && accessibleSet.has(a.pageId),
      );
    }

    return new Map(visible.map((a) => [a.id, a]));
  }

  async turnPageMentionsToLinks(
    prosemirrorJson: any,
    workspaceId: string,
    baseUrl: string,
    userId?: string,
    ignorePermissions = false,
  ) {
    const doc = jsonToNode(prosemirrorJson);

    let pageMentionIds: string[] = [];

    doc.descendants((node: Node) => {
      if (node.type.name === 'mention' && node.attrs.entityType === 'page') {
        if (node.attrs.entityId) {
          pageMentionIds.push(node.attrs.entityId);
        }
      }
    });

    if (pageMentionIds.length < 1) {
      return prosemirrorJson;
    }

    if (!ignorePermissions && userId) {
      pageMentionIds = await this.pagePermissionRepo.filterAccessiblePageIds({
        pageIds: pageMentionIds,
        userId,
      });
    }

    const pages =
      pageMentionIds.length > 0
        ? await this.db
            .selectFrom('pages')
            .select([
              'id',
              'slugId',
              'title',
              'creatorId',
              'spaceId',
              'workspaceId',
            ])
            .select((eb) => this.pageRepo.withSpace(eb))
            .where('id', 'in', pageMentionIds)
            .where('workspaceId', '=', workspaceId)
            .execute()
        : [];

    const pageMap = new Map(pages.map((page) => [page.id, page]));

    let editorState = EditorState.create({
      doc: doc,
    });

    const transaction = editorState.tr;

    let offset = 0;

    const replaceMentionWithLink = (
      node: Node,
      pos: number,
      title: string,
      slugId: string,
      spaceSlug: string,
    ) => {
      const linkTitle = title || 'untitled';
      const truncatedTitle = linkTitle?.substring(0, 70);
      const pageSlug = `${slugify(truncatedTitle)}-${slugId}`;

      const link = `${baseUrl}/s/${spaceSlug}/p/${pageSlug}`;

      const linkMark = editorState.schema.marks.link.create({ href: link });
      const linkTextNode = editorState.schema.text(linkTitle, [linkMark]);

      const from = pos + offset;
      const to = pos + offset + node.nodeSize;

      transaction.replaceWith(from, to, linkTextNode);
      offset += linkTextNode.nodeSize - node.nodeSize;
    };

    editorState.doc.descendants((node: Node, pos: number) => {
      if (node.type.name === 'mention' && node.attrs.entityType === 'page') {
        const { entityId: pageId, slugId, label } = node.attrs;
        const page = pageMap.get(pageId);

        if (page) {
          replaceMentionWithLink(
            node,
            pos,
            page.title,
            page.slugId,
            page.space.slug,
          );
        } else {
          replaceMentionWithLink(node, pos, label, slugId, 'undefined');
        }
      }
    });

    if (transaction.docChanged) {
      editorState = editorState.apply(transaction);
    }

    const updatedDoc = editorState.doc;

    return updatedDoc.toJSON();
  }

  private async getWorkspaceBaseUrl(workspaceId: string): Promise<string> {
    const workspace = await this.db
      .selectFrom('workspaces')
      .select('hostname')
      .where('id', '=', workspaceId)
      .executeTakeFirst();

    return this.domainService.getUrl(workspace?.hostname);
  }

  private async filterPagesForExport(
    pages: Page[],
    rootPageId: string | null,
    userId: string,
    spaceId: string,
  ): Promise<Page[]> {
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

        if (
          page.id === rootPageId ||
          (rootPageId === null && page.parentPageId === null)
        ) {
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
