import * as JSZip from 'jszip';
import { PageDocxRenderer } from './render-page-docx';

jest.mock('p-limit', () => ({
  __esModule: true,
  default: () => (task: () => unknown) => task(),
}));

const text = (value: string) => ({ type: 'text', text: value });
const paragraph = (value: string) => ({
  type: 'paragraph',
  content: [text(value)],
});

describe('PageDocxRenderer', () => {
  it('exports native Word text and tables with an authorized image and explicit page break', async () => {
    const id = 'd9047247-647f-43a3-8af1-e457dfd8d649';
    const image = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/nfoAAAAASUVORK5CYII=',
      'base64',
    );
    const storage = { read: jest.fn().mockResolvedValue(image) };
    const resources = {
      load: jest.fn().mockResolvedValue({
        transclusions: [],
        attachments: new Map([
          [
            id,
            {
              fileName: 'authorized.png',
              filePath: 'fixture',
              fileSize: image.length,
              mimeType: 'image/png',
            },
          ],
        ]),
      }),
    };
    const renderer = new PageDocxRenderer(resources as never, storage as never);
    const content = {
      type: 'doc',
      content: [
        paragraph('正文可以编辑'),
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                { type: 'tableHeader', content: [paragraph('表格原始数值')] },
              ],
            },
            {
              type: 'tableRow',
              content: [{ type: 'tableCell', content: [paragraph('412.6')] }],
            },
          ],
        },
        {
          type: 'image',
          attrs: {
            src: '/api/files/' + id + '/authorized.png',
            attachmentId: id,
          },
        },
        {
          type: 'image',
          attrs: { src: 'https://example.test/image.png', alt: '外部图片说明' },
        },
        { type: 'pageBreak' },
        paragraph('文末'),
      ],
    };

    const result = await renderer.render(
      { title: '导出标题', workspaceId: 'workspace' } as never,
      content,
      'https://akasha.example.test',
      'user',
    );
    const archive = await JSZip.loadAsync(result);
    const xml = await archive.file('word/document.xml').async('string');

    expect(xml).toContain('导出标题');
    expect(xml).toContain('正文可以编辑');
    const bodyParagraph = xml
      .split('</w:p>')
      .find((p) => p.includes('正文可以编辑'));
    expect(bodyParagraph).toContain('w:line="240"');
    expect(bodyParagraph).toContain('w:lineRule="auto"');
    expect(xml).toContain('<w:tbl>');
    expect(xml).toContain('412.6');
    expect(xml).toContain('<w:tblHeader');
    expect(xml).toMatch(/<w:gridCol w:w="[1-9]\d{3}"/);
    expect(xml).toContain('w:type="page"');
    expect(xml).toContain('外部图片说明');
    expect(xml).toContain('文末');
    expect(xml.match(/<w:drawing>/g)).toHaveLength(1);
    const media = archive.file(/^word\/media\/.+\.png$/);
    expect(media.length).toBeGreaterThan(0);
    for (const file of media)
      expect(await file.async('nodebuffer')).toEqual(image);
    expect(storage.read).toHaveBeenCalledTimes(1);
  });
});
