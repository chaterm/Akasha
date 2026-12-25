import { Injectable } from '@nestjs/common';
import type { Page } from '@akasha/db/types/entity.types';
import htmlToDocx = require('@turbodocx/html-to-docx');
import { load, type CheerioAPI } from 'cheerio';
import pLimit from 'p-limit';
import { jsonToHtml } from '../../collaboration/collaboration.util';
import { getMimeType } from '../../common/helpers/file.helper';
import { extractAttachmentIdFromUrl } from '../../common/helpers/prosemirror/utils';
import { StorageService } from '../storage/storage.service';
import { PageExportResources, type ExportImage } from './page-export-resources';
import { getPageTitle } from './utils';

const imageTypes = new Set(['image/png', 'image/jpeg', 'image/gif']);
const rasterDataUrl =
  /^data:image\/(?:png|jpeg|gif);base64,([a-z0-9+/]+={0,2})$/i;
const maxImageBytes = 24 * 1024 * 1024;

@Injectable()
export class PageDocxRenderer {
  private readonly renderLimit = pLimit(2);

  constructor(
    private readonly resources: PageExportResources,
    private readonly storage: StorageService,
  ) {}

  async render(
    page: Page,
    content: unknown,
    workspaceUrl: string,
    userId?: string,
    agentSpaceIds?: string[],
  ): Promise<Buffer> {
    const { transclusions, attachments } = await this.resources.load(
      content,
      page.workspaceId,
      userId,
      agentSpaceIds,
    );

    return this.renderLimit(async () => {
      const $ = load(jsonToHtml(content), {}, false);
      const title = getPageTitle(page.title);
      $('<h1>').text(title).prependTo($.root());

      const references = new Map(
        transclusions.map((item) => [
          `${item.sourcePageId}:${item.transclusionId}`,
          item,
        ]),
      );
      $('[data-type="transclusionReference"]').each((_, node) => {
        const reference = $(node);
        const item = references.get(
          `${reference.attr('data-source-page-id')}:${reference.attr('data-transclusion-id')}`,
        );
        reference.replaceWith(
          item && 'content' in item
            ? jsonToHtml(item.content)
            : $('<p>').text('[Synced block unavailable]'),
        );
      });

      $('script, style, link, base, object, embed, svg').remove();
      // Render external media as links and supply only local image bytes to the converter.
      $('iframe, video, audio').each((_, node) => {
        const media = $(node);
        const url =
          media.attr('src') || media.find('source').first().attr('src');
        const label = media.attr('title') || url || `[${node.tagName}]`;
        media.replaceWith(
          url
            ? $('<p>').append($('<a>').attr('href', url).text(label))
            : $('<p>').text(label),
        );
      });
      await this.embedImages($, attachments);
      $('a[href]').each((_, node) => {
        const link = $(node);
        const href = link.attr('href');
        if (href.startsWith('#')) return;
        let url: URL;
        try {
          url = new URL(href, workspaceUrl);
        } catch {
          link.removeAttr('href');
          return;
        }
        if (['http:', 'https:', 'mailto:'].includes(url.protocol))
          link.attr('href', url.href);
        else link.removeAttr('href');
      });
      this.prepareTables($);
      $('p, li').each((_, node) => {
        const paragraph = $(node);
        if (!paragraph.css('line-height')) paragraph.css('line-height', '1');
      });

      const output = await htmlToDocx($.html(), null, {
        title,
        creator: 'Akasha',
        lang: 'zh-CN',
        pageSize: { width: 11906, height: 16838 },
        browserLayout: true,
        table: {
          row: { cantSplit: false },
          borderOptions: { size: 4, stroke: 'single', color: 'CED4DA' },
        },
        imageProcessing: { maxImageSize: maxImageBytes },
      });
      return output instanceof Blob
        ? Buffer.from(await output.arrayBuffer())
        : Buffer.isBuffer(output)
          ? output
          : Buffer.from(output);
    });
  }

  private prepareTables($: CheerioAPI) {
    $('table').each((_, node) => {
      const table = $(node);
      table.css({ width: '100%', 'min-width': '', 'table-layout': 'fixed' });

      const columns = table.children('colgroup').children('col').toArray();
      const widths = columns.map(
        (column) =>
          parseFloat($(column).css('width') || $(column).attr('width')) || 0,
      );
      const assigned = widths.filter((width) => width > 0);
      if (assigned.length === 0) {
        // Tiptap's 25 px minimums are editing constraints, not Word column widths.
        table.children('colgroup').remove();
      } else {
        const average =
          assigned.reduce((sum, width) => sum + width, 0) / assigned.length;
        const weights = widths.map((width) => width || average);
        const total = weights.reduce((sum, width) => sum + width, 0);
        columns.forEach((column, index) => {
          $(column).attr('style', `width: ${(weights[index] / total) * 100}%`);
        });
      }

      const row = table.children('tbody').first().children('tr').first();
      const cells = row.children().toArray();
      if (
        !table.children('thead').length &&
        cells.length &&
        cells.every(
          (cell) =>
            $(cell).is('th') && Number($(cell).attr('rowspan') || 1) === 1,
        )
      ) {
        table.prepend($('<thead>').append(row));
      }
    });
  }

  private async embedImages(
    $: CheerioAPI,
    attachments: Map<string, ExportImage>,
  ) {
    const embedded = new Map<string, string>();
    let remaining = maxImageBytes;

    for (const node of $('img').toArray()) {
      const image = $(node);
      const source = image.attr('src') || '';
      const inline = rasterDataUrl.exec(source);
      image.removeAttr('srcset');
      if (inline) {
        const bytes = Buffer.byteLength(inline[1], 'base64');
        if (bytes <= remaining) {
          remaining -= bytes;
          continue;
        }
      }

      const id =
        image.attr('data-attachment-id') ||
        image.parent().attr('data-attachment-id') ||
        extractAttachmentIdFromUrl(source);
      const file = attachments.get(id);
      if (file && !embedded.has(id)) {
        const contentType = imageTypes.has(file.mimeType)
          ? file.mimeType
          : getMimeType(file.fileName);
        if (imageTypes.has(contentType) && Number(file.fileSize) <= remaining) {
          const buffer = await this.storage
            .read(file.filePath)
            .catch(() => undefined);
          if (buffer?.length && buffer.length <= remaining) {
            remaining -= buffer.length;
            embedded.set(
              id,
              `data:${contentType};base64,${buffer.toString('base64')}`,
            );
          }
        }
      }

      const dataUrl = embedded.get(id);
      if (dataUrl) image.attr('src', dataUrl);
      else
        image.replaceWith(
          $('<span>').text(image.attr('alt') || file?.fileName || '[Image]'),
        );
    }
  }
}
