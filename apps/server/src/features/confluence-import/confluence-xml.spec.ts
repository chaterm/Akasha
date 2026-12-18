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
      { objectId: '21', pageId: '10', version: 2, modifier: null },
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
    expect(html).toContain('see attachment history');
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
});
