import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { load } from 'cheerio';
import { ImportAttachmentService } from './import-attachment.service';
import { buildAttachmentCandidates } from '../utils/import.utils';

jest.mock('@sindresorhus/slugify', () => ({
  __esModule: true,
  default: (value: string) => value,
}));

jest.mock('p-limit', () => ({
  __esModule: true,
  default: () => (task: () => Promise<unknown>) => task(),
}));

describe('ImportAttachmentService.processAttachments', () => {
  let extractDir: string;

  beforeEach(async () => {
    extractDir = await fs.mkdtemp(path.join(os.tmpdir(), 'import-att-'));
    await fs.mkdir(path.join(extractDir, 'attachments/100'), {
      recursive: true,
    });
    await fs.writeFile(path.join(extractDir, 'attachments/100/101.pdf'), 'a');
    await fs.writeFile(path.join(extractDir, 'attachments/100/102.pdf'), 'b');
  });

  afterEach(async () => {
    await fs.rm(extractDir, { recursive: true, force: true });
  });

  function createService() {
    const service = new ImportAttachmentService(
      {} as never,
      {} as never,
      {} as never,
    );
    (service as any).uploadWithRetry = async () => true;
    return service;
  }

  it('keeps the Confluence file name on embedded PDFs', async () => {
    const html = `
      <p><a class="confluence-embedded-file"
        href="/download/attachments/100/%E9%99%84%E4%BB%B6%E4%B8%80.pdf?version=1&amp;api=v2"
        data-linked-resource-default-alias="附件一.pdf"
        data-mime-type="application/pdf"><img src="rest/documentConversion/latest/conversion/thumbnail/101/1"/></a></p>
      <p><a class="confluence-embedded-file"
        href="/download/attachments/100/%E9%99%84%E4%BB%B6%E4%BA%8C.pdf?version=1&amp;api=v2"
        data-mime-type="application/pdf">附件二</a></p>`;

    const result = await createService().processAttachments({
      html,
      pageRelativePath: '100.html',
      extractDir,
      pageId: 'page-1',
      fileTask: { workspaceId: 'ws-1' } as never,
      attachmentCandidates: await buildAttachmentCandidates(extractDir),
      pageAttachments: [
        {
          href: 'attachments/100/101.pdf',
          fileName: '附件一.pdf',
          mimeType: 'application/pdf',
        },
        {
          href: 'attachments/100/102.pdf',
          fileName: '附件二.pdf',
          mimeType: 'application/pdf',
        },
      ],
      isConfluenceImport: true,
    });

    const $ = load(result);
    const pdfNames = $('div[data-type="pdf"]')
      .toArray()
      .map((el) => $(el).attr('data-name'));
    expect(pdfNames).toEqual(['附件一.pdf', '附件二.pdf']);
    expect($('div[data-type="attachment"]')).toHaveLength(0);
  });

  it('keeps an inline attachment after the paragraph text that introduces it', async () => {
    const html =
      '<table><tbody><tr><td><p>安装说明文档可见附件列表：<a href="attachments/100/readme.md">readme.md</a></p></td></tr></tbody></table>';
    await fs.writeFile(
      path.join(extractDir, 'attachments/100/readme.md'),
      'readme',
    );

    const result = await createService().processAttachments({
      html,
      pageRelativePath: '100.html',
      extractDir,
      pageId: 'page-1',
      fileTask: { workspaceId: 'ws-1' } as never,
      attachmentCandidates: await buildAttachmentCandidates(extractDir, {
        includeMarkdown: true,
      }),
      pageAttachments: [],
      isConfluenceImport: true,
    });

    const $ = load(result);
    expect($('td').text().startsWith('安装说明文档可见附件列表：')).toBe(true);
    expect($('td > div[data-type="attachment"]')).toHaveLength(1);
  });
});
