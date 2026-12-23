import { parseConfluenceXml } from './confluence-xml';
import {
  confluenceStorageToHtml,
  repairHistoricalEntities,
} from './confluence-storage-html';
import { ImportService } from '../../integrations/import/services/import.service';

import { confluenceXmlFixture as fixture } from './confluence-xml.test-fixture';

jest.mock('@sindresorhus/slugify', () => (value: string) => value);

describe('Confluence XML space export', () => {
  it('joins historical revisions and attachment file paths to the current page ID', () => {
    const parsed = parseConfluenceXml(fixture);
    expect([...parsed.pageIds]).toEqual(['10']);
    expect(parsed.revisions).toMatchObject([
      {
        objectId: '20',
        pageId: '10',
        version: 1,
        body: '<p>formerly published</p>',
        date: new Date('2019-01-02T03:04:05.001Z'),
        modifier: {
          key: 'u1',
          name: 'Editor',
          email: 'editor@example.com',
        },
      },
      {
        objectId: '21',
        pageId: '10',
        version: 2,
        modifier: {
          key: 'u3',
          name: 'Snapshot Author',
          email: null,
        },
      },
      { objectId: '22', pageId: '10', version: 3, body: undefined },
    ]);
    expect(parsed.attachments).toMatchObject([
      {
        historical: false,
        relativePath: 'attachments/10/30/2',
        creator: { key: 'u2', email: 'uploader@example.com' },
      },
      { historical: true, relativePath: 'attachments/10/30/1' },
    ]);
    expect(parsed.drafts).toBe(1);
    expect(parsed.excludedAttachments).toBe(1);
  });

  it('rejects malformed XML and XML declarations of external entities', () => {
    expect(() =>
      parseConfluenceXml(Buffer.from('<hibernate-generic>')),
    ).toThrow('Malformed');
    expect(() =>
      parseConfluenceXml(
        Buffer.from(
          '<!DOCTYPE hibernate-generic SYSTEM "file:///nonexistent-local-file"><hibernate-generic/>',
        ),
      ),
    ).toThrow('document type declarations');
  });
});

describe('Confluence historical body conversion', () => {
  it('preserves repeated non-breaking spaces in the saved history text', async () => {
    const xml = fixture
      .toString()
      .replace(
        'formerly published',
        'before&nbsp; &nbsp; &nbsp after &amp;nbsp;&ldquo;文本&rdquo;&#160;&#xA0;',
      );
    const { body } = parseConfluenceXml(Buffer.from(xml)).revisions[0];
    const html = confluenceStorageToHtml(body, () => undefined);
    const doc = await ImportService.prototype.processHTML(html);
    expect(doc.content[0].content[0].text).toBe(
      'before\u00a0 \u00a0 \u00a0 after \u00a0“文本”\u00a0\u00a0',
    );
  });

  it('keeps line breaks, inline formatting and table cells in historical HTML', async () => {
    const html = confluenceStorageToHtml(
      '<H2>参数</H2><P>第一行<BR>&nbsp; <strong>第二行</strong><br/><em>第三行</em></P>' +
        '<table><tr><th>标题</th><td>甲<br>乙</td></tr></table>' +
        '<ol start="3"><li>列表</li></ol>',
      () => undefined,
    );
    const doc = await ImportService.prototype.processHTML(html);
    expect(doc.content).toMatchObject([
      { type: 'heading', attrs: { level: 2 } },
      {
        type: 'paragraph',
        content: [
          { text: '第一行' },
          { type: 'hardBreak' },
          { text: '\u00a0 ' },
          { text: '第二行', marks: [{ type: 'bold' }] },
          { type: 'hardBreak' },
          { text: '第三行', marks: [{ type: 'italic' }] },
        ],
      },
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              { type: 'tableHeader' },
              {
                type: 'tableCell',
                content: [
                  {
                    type: 'paragraph',
                    content: [
                      { text: '甲' },
                      { type: 'hardBreak' },
                      { text: '乙' },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      { type: 'orderedList', attrs: { start: 3 } },
    ]);
  });

  it('decodes a fully escaped body through the same tag and attribute filters', () => {
    const html = confluenceStorageToHtml(
      '&lt;p onclick=&quot;bad()&quot;&gt;A&amp;nbsp;&lt;b&gt;B&lt;/b&gt;&lt;/p&gt;' +
        '&lt;script&gt;bad()&lt;/script&gt;',
      () => undefined,
    );
    expect(html).toBe('<p>A\u00a0<b>B</b></p>');
  });

  it('recovers Confluence bodies with a space before the CDATA terminator', () => {
    const html = confluenceStorageToHtml(
      '<p>前文</p><ac:link><ac:plain-text-link-body><![CDATA[链接]] ></ac:plain-text-link-body></ac:link><table><tr><td>表格</td></tr></table>',
      () => undefined,
    );
    expect(html).toContain('<p>前文</p>');
    expect(html).toContain('链接');
    expect(html).toContain('<table><tr><td>表格</td></tr></table>');
    expect(html).not.toContain('&lt;table');
  });

  it('preserves code literals and turns exported JSON indentation into spaces', async () => {
    const html = confluenceStorageToHtml(
      '<pre>{<br> &nbsp; &nbsp;&quot;key&quot;: 1<br>}</pre>' +
        '<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[{\n &nbsp; &nbsp;"x": "<br>&nbsp;"\n}]]></ac:plain-text-body></ac:structured-macro>' +
        '<p><code>&lt;b&gt;&amp;nbsp;&lt;/b&gt;</code></p>',
      () => undefined,
    );
    const doc = await ImportService.prototype.processHTML(html);
    expect(doc.content[0].content[0].text).toBe('{\n    "key": 1\n}');
    expect(doc.content[1].content[0].text).toBe('{\n    "x": "<br>&nbsp;"\n}');
    expect(doc.content[2].content[0].text).toBe('<b>&nbsp;</b>');
  });

  it('retains supported text styles without copying unrelated CSS', async () => {
    const html = confluenceStorageToHtml(
      '<p style="text-align: center"><span style="color: rgb(23, 43, 77); font-weight: bold; background: url(https://example.test)">颜色</span></p>',
      () => undefined,
    );
    expect(html).not.toContain('example.test');
    const doc = await ImportService.prototype.processHTML(html);
    expect(doc.content[0].attrs.textAlign).toBe('center');
    expect(doc.content[0].content[0].marks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'bold' }),
        expect.objectContaining({
          type: 'textStyle',
          attrs: expect.objectContaining({
            color: expect.stringContaining('23'),
          }),
        }),
      ]),
    );
  });

  it('repairs stored entities once without changing inline code, strings or attributes', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '&ldquo;A&nbsp;B&rdquo;' },
            { type: 'text', text: '&nbsp;', marks: [{ type: 'code' }] },
          ],
        },
        {
          type: 'codeBlock',
          content: [
            { type: 'text', text: '{\n &nbsp; &nbsp;"x": "&nbsp;"\n}' },
          ],
        },
        { type: 'image', attrs: { src: '/files/&nbsp;.png' } },
      ],
    };
    expect(repairHistoricalEntities(doc)).toBe(true);
    expect(doc.content[0].content.map((node) => node.text)).toEqual([
      '“A\u00a0B”',
      '&nbsp;',
    ]);
    expect(doc.content[1].content[0].text).toBe('{\n    "x": "&nbsp;"\n}');
    expect(doc.content[2].attrs.src).toBe('/files/&nbsp;.png');
    expect(repairHistoricalEntities(doc)).toBe(false);
  });

  const file = {
    id: '111',
    url: '/api/files/111/old.png',
    name: 'old.png',
    mime: 'image/png',
    size: 8,
  };
  it('passes explicit version and page scope to the resolver without guessing', () => {
    const resolve = jest.fn((_name, version, samePage) =>
      version === '1' && samePage ? file : undefined,
    );
    const html = confluenceStorageToHtml(
      '<p><ac:image><ri:attachment ri:filename="old.png" ri:version-at-save="1" /></ac:image></p><ac:link><ri:attachment ri:filename="old.png"><ri:page ri:content-title="Other" /></ri:attachment></ac:link>',
      resolve,
    );
    expect(resolve.mock.calls).toEqual([
      ['old.png', '1', true],
      ['old.png', undefined, false],
    ]);
    expect(html).toContain('src="/api/files/111/old.png"');
    expect(html).not.toContain('see attachment history');
  });

  it('preserves rich macro content without retaining executable markup or remote media', () => {
    const html = confluenceStorageToHtml(
      '<ac:structured-macro ac:name="info"><ac:rich-text-body><p onclick="noop()">hello</p></ac:rich-text-body></ac:structured-macro><script>discard me</script><img src="https://example.test/image.png" /><a href="javascript:void(0)">label</a>',
      () => undefined,
    );
    expect(html).toContain('data-type="callout"');
    expect(html).toContain('<p>hello</p>');
    expect(html).toContain('<a>label</a>');
    expect(html).not.toMatch(/discard me|onclick|javascript:|example\.test/);
  });

  it('drops dynamic macros that have no historical representation', () => {
    const html = confluenceStorageToHtml(
      [
        '<p>正文</p>',
        '<ac:structured-macro ac:name="attachments" />',
        '<ac:structured-macro ac:name="livesearch" />',
        '<ac:structured-macro ac:name="create-from-template" />',
        '<ac:structured-macro ac:name="content-report-table" />',
      ].join(''),
      () => undefined,
    );

    expect(html).toContain('<p>正文</p>');
    expect(html).not.toContain('Confluence attachments');
    expect(html).not.toContain('Confluence macro: livesearch');
    expect(html).not.toContain('Confluence macro: create-from-template');
    expect(html).not.toContain('Confluence macro: content-report-table');
  });

  it('renders an attachments macro as a historical file list when files are available', () => {
    const html = confluenceStorageToHtml(
      '<ac:structured-macro ac:name="attachments" />',
      Object.assign(() => undefined, {
        list: () => [
          {
            id: 'file-1',
            url: '/api/files/file-1/report.pdf',
            name: 'report.pdf',
            mime: 'application/pdf',
            size: 42,
            modifiedAt: '2026-12-23',
          },
        ],
      }),
    );
    expect(html).toContain('data-type="fileList"');
    expect(html).toContain('data-attachment-name="report.pdf"');
    expect(html).toContain('data-attachment-modified-at="2026-12-23"');
  });

  it('does not infer an attachment list from a code example', () => {
    const html = confluenceStorageToHtml(
      '<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[<ac:structured-macro ac:name="attachments" />]]></ac:plain-text-body></ac:structured-macro>',
      Object.assign(() => undefined, {
        list: () => [
          {
            id: 'file-1',
            url: '/api/files/file-1/report.pdf',
            name: 'report.pdf',
            mime: 'application/pdf',
            size: 42,
          },
        ],
      }),
    );
    expect(html).not.toContain('data-type="fileList"');
  });

  it('does not append a file list when the page has no file-list marker', () => {
    const html = confluenceStorageToHtml(
      '<p>正文</p>',
      Object.assign(() => undefined, {
        list: () => [
          {
            id: 'file-1',
            url: '/api/files/file-1/report.pdf',
            name: 'report.pdf',
            mime: 'application/pdf',
            size: 42,
          },
        ],
      }),
    );
    expect(html).not.toContain('data-type="fileList"');
  });

  it('converts expandable and status macros and drops external image placeholders', () => {
    const html = confluenceStorageToHtml(
      [
        '<ac:structured-macro ac:name="expand"><ac:parameter ac:name="title">版本说明</ac:parameter><ac:rich-text-body><p>历史内容</p></ac:rich-text-body></ac:structured-macro>',
        '<ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">Green</ac:parameter><ac:parameter ac:name="title">已发布</ac:parameter></ac:structured-macro>',
        '<ac:image><ri:url ri:value="https://example.test/image.png" /></ac:image>',
      ].join(''),
      () => undefined,
    );

    expect(html).toContain('<details open>');
    expect(html).toContain('data-type="detailsContent"');
    expect(html).toContain('data-type="status" data-color="green"');
    expect(html).toContain('已发布');
    expect(html).not.toContain('Confluence external image');
    expect(html).not.toContain('example.test');
  });
});
