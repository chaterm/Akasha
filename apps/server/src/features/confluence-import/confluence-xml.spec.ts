import { parseConfluenceXml } from './confluence-xml';
import { confluenceStorageToHtml } from './confluence-storage-html';

import { confluenceXmlFixture as fixture } from './confluence-xml.test-fixture';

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
