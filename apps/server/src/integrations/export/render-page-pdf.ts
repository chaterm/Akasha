import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Page as WikiPage } from '@akasha/db/types/entity.types';
import pLimit from 'p-limit';
import { launch, type Browser, type HTTPRequest } from 'puppeteer-core';
import { getMimeType } from '../../common/helpers/file.helper';
import { extractAttachmentIdFromUrl } from '../../common/helpers/prosemirror/utils';
import type { TransclusionLookup } from '../../core/page/transclusion/transclusion.types';
import { EnvironmentService } from '../environment/environment.service';
import { StorageService } from '../storage/storage.service';
import { PdfLayout } from './dto/export-dto';
import { PageExportResources, type ExportImage } from './page-export-resources';

const timeout = 30_000;
const maxImageBytes = 24 * 1024 * 1024;
const a4WidthMm = 210;
const a4HeightMm = 297;
const verticalPrintMarginMm = 16;
const horizontalPrintMarginMm = 14;
// Keep each sheet below the 200-inch page size supported by common PDF viewers.
const maxContinuousHeightMm = 5000;
const imageTypes = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/svg+xml',
]);

type RenderData = {
  pageId: string;
  title: string;
  content: unknown;
};

@Injectable()
export class PagePdfRenderer {
  private readonly logger = new Logger(PagePdfRenderer.name);
  private readonly renderLimit = pLimit(2);

  constructor(
    private readonly env: EnvironmentService,
    private readonly storage: StorageService,
    private readonly resources: PageExportResources,
  ) {}

  async render(
    page: WikiPage,
    content: unknown,
    workspaceUrl: string,
    userId?: string,
    agentSpaceIds?: string[],
    layout?: PdfLayout,
  ): Promise<Buffer> {
    const { transclusions, attachments } = await this.resources.load(
      content,
      page.workspaceId,
      userId,
      agentSpaceIds,
    );
    return this.renderLimit(() =>
      this.print(
        { pageId: page.id, title: page.title || 'untitled', content },
        transclusions,
        attachments,
        workspaceUrl,
        layout,
      ),
    );
  }

  private startBrowser(): Promise<Browser> {
    return launch({
      executablePath:
        process.platform === 'darwin'
          ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
          : '/usr/bin/chromium',
      headless: true,
      pipe: true,
      timeout,
      protocolTimeout: timeout,
      args: ['--disable-dev-shm-usage'],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
      },
    });
  }

  private async print(
    data: RenderData,
    transclusions: TransclusionLookup[],
    attachments: Map<string, ExportImage>,
    workspaceUrl: string,
    layout = PdfLayout.A4,
  ): Promise<Buffer> {
    const development = this.env.isDevelopment();
    const origin = new URL(
      development
        ? this.env.getAppUrl()
        : `http://127.0.0.1:${this.env.getPort()}`,
    ).origin;
    const pageUrl = new URL(
      `/pdf-render/${encodeURIComponent(data.pageId)}`,
      origin,
    );
    let browser: Browser;
    let stage = 'starting Chromium';

    try {
      browser = await this.startBrowser();
      stage = 'loading the read-only page';
      const tab = await browser.newPage();
      tab.setDefaultTimeout(timeout);
      await tab.setViewport({ width: 900, height: 1000 });
      await tab.emulateMediaFeatures([
        { name: 'prefers-color-scheme', value: 'light' },
      ]);
      await tab.setBypassServiceWorker(true);
      await tab.setRequestInterception(true);

      const respondWithImage = this.createImageResponder(attachments);
      tab.on('request', (request) => {
        const url = new URL(request.url());
        const type = request.resourceType();
        if (request.method() === 'GET' && type === 'image') {
          const id = extractAttachmentIdFromUrl(url.pathname);
          if (id) return respondWithImage(request, id);
        }
        if (url.origin === origin && request.method() === 'POST') {
          if (url.pathname === '/api/pdf-export/render')
            return respondJson(request, data);
          if (url.pathname === '/api/pages/transclusion/lookup') {
            return respondJson(request, { items: transclusions });
          }
        }
        if (
          url.origin === origin &&
          request.method() === 'GET' &&
          ((url.href === pageUrl.href && request.frame() === tab.mainFrame()) ||
            (type !== 'document' && isClientAsset(url.pathname, development)))
        ) {
          return request.continue();
        }
        return request.abort();
      });

      const response = await tab.goto(pageUrl.href, {
        waitUntil: 'domcontentloaded',
      });
      if (!response?.ok())
        throw new Error('Could not load the PDF render page');

      await tab.waitForFunction(
        () =>
          document.querySelector('.pdf-render-page .page-title + .tiptap') ||
          document.querySelector(
            '.pdf-render-page .tiptap:not(.page-title .tiptap)',
          ) ||
          document.querySelector('[data-pdf-render-error]'),
      );
      if (await tab.$('[data-pdf-render-error]')) {
        throw new Error('The PDF render page rejected its data');
      }
      stage = 'loading images and fonts';
      await tab.waitForNetworkIdle({ idleTime: 500 });

      await tab.evaluate(async (baseUrl) => {
        const root = document.querySelector('.pdf-render-page');
        for (const link of root.querySelectorAll<HTMLAnchorElement>(
          'a[href^="/"]',
        )) {
          const href = link.getAttribute('href');
          if (!href.startsWith('//')) link.href = new URL(href, baseUrl).href;
        }

        await Promise.all([
          document.fonts.ready,
          ...Array.from(root.querySelectorAll('img'), (image) =>
            image.decode().catch(() => undefined),
          ),
        ]);

        for (const table of root.querySelectorAll('table')) {
          // Preserve the editor's proportions when the print stylesheet fits a table to A4.
          const wrapper = table.closest('.tableWrapper');
          if (wrapper?.clientWidth) {
            const width = Math.min(
              100,
              (table.getBoundingClientRect().width / wrapper.clientWidth) * 100,
            );
            table.style.setProperty('--pdf-table-width', `${width}%`);
          }
          const columns = Array.from(
            table.querySelectorAll<HTMLElement>(':scope > colgroup > col'),
          );
          const widths = columns.map(
            (column) => column.getBoundingClientRect().width,
          );
          const totalWidth = widths.reduce((sum, width) => sum + width, 0);
          if (widths.length && widths.every((width) => width > 0)) {
            columns.forEach((column, index) => {
              column.style.setProperty(
                '--pdf-column-width',
                `${(widths[index] / totalWidth) * 100}%`,
              );
            });
          }

          const row = table.tBodies[0]?.rows[0];
          if (
            !table.tHead &&
            row?.cells.length &&
            Array.from(row.cells).every(
              (cell) => cell.tagName === 'TH' && cell.rowSpan === 1,
            )
          ) {
            table.createTHead().append(row);
          }
        }
      }, workspaceUrl);

      stage = 'printing the page';
      await tab.emulateMediaType('print');
      if (layout === PdfLayout.Continuous) {
        const contentHeight = await tab.$eval('.pdf-render-page', (root) => {
          root.setAttribute('data-continuous', '');
          return Math.max(
            root.scrollHeight,
            root.getBoundingClientRect().height,
          );
        });
        const heightMm = Math.min(
          maxContinuousHeightMm,
          Math.max(
            a4HeightMm,
            Math.ceil(((contentHeight + 2) * 25.4) / 96) +
              verticalPrintMarginMm * 2,
          ),
        );
        await tab.addStyleTag({
          content: `@page { size: ${a4WidthMm}mm ${heightMm}mm; margin: ${verticalPrintMarginMm}mm ${horizontalPrintMarginMm}mm; }`,
        });
      }
      return Buffer.from(
        await tab.pdf({
          format: 'A4',
          margin: {
            top: `${verticalPrintMarginMm}mm`,
            bottom: `${verticalPrintMarginMm}mm`,
            left: `${horizontalPrintMarginMm}mm`,
            right: `${horizontalPrintMarginMm}mm`,
          },
          preferCSSPageSize: true,
          printBackground: true,
          timeout,
        }),
      );
    } catch (error) {
      this.logger.warn(
        `Page PDF export failed while ${stage} for ${data.pageId} (${error instanceof Error ? error.name : 'unknown error'})`,
      );
      throw new ServiceUnavailableException(
        'PDF export could not render the page. Check the Chromium setup and PDF render origin.',
      );
    } finally {
      await browser?.close().catch(() => undefined);
    }
  }

  private createImageResponder(attachments: Map<string, ExportImage>) {
    let remaining = maxImageBytes;
    const images = new Map<
      string,
      Promise<{ body: Buffer; contentType: string } | undefined>
    >();
    return async (request: HTTPRequest, id: string) => {
      const file = attachments.get(id);
      if (!file) return request.respond({ status: 404 });

      if (!images.has(id)) {
        const contentType = imageTypes.has(file.mimeType)
          ? file.mimeType
          : getMimeType(file.fileName);
        const size = Number(file.fileSize);
        if (!imageTypes.has(contentType) || size > remaining) {
          return request.respond({ status: 404 });
        }
        remaining -= size;
        images.set(
          id,
          this.storage
            .read(file.filePath)
            .then((body) => {
              remaining += size;
              if (body.length > remaining) return;
              remaining -= body.length;
              return { body, contentType };
            })
            .catch(() => {
              remaining += size;
              return undefined;
            }),
        );
      }
      const image = await images.get(id);
      return request.respond(
        image ? { status: 200, ...image } : { status: 404 },
      );
    };
  }
}

function respondJson(request: HTTPRequest, data: unknown) {
  return request.respond({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ data }),
  });
}

function isClientAsset(path: string, development: boolean): boolean {
  if (/^\/(assets|locales|icons)\//.test(path) || path === '/manifest.json')
    return true;
  return (
    development &&
    /^\/(src|node_modules|@fs|@id|@vite|@react-refresh)(\/|$)/.test(path)
  );
}
