import { load } from 'cheerio';
import {
  detectConfluenceLegacyLinkPrefix,
  prefixConfluenceLegacyLinks,
} from '../../../features/confluence-import/confluence-legacy-links';

describe('prefixConfluenceLegacyLinks', () => {
  it('adds the legacy Confluence origin to unresolved page links', () => {
    const $ = load(
      '<p><a class="page" href="/pages/viewpage.action?pageId=42">目标</a></p>',
    );

    prefixConfluenceLegacyLinks($, 'https://doc.example.test');

    expect($('a.page').attr('href')).toBe(
      'https://doc.example.test/pages/viewpage.action?pageId=42',
    );
  });

  it('leaves application links and already absolute links unchanged', () => {
    const $ = load(
      '<p><a class="api" href="/api/files/1">文件</a>' +
        '<a class="external" href="https://other.example.test/pages/viewpage.action?pageId=2">外部</a></p>',
    );

    prefixConfluenceLegacyLinks($, 'https://doc.example.test');

    expect($('a.api').attr('href')).toBe('/api/files/1');
    expect($('a.external').attr('href')).toBe(
      'https://other.example.test/pages/viewpage.action?pageId=2',
    );
  });

  it('detects the Confluence origin from exported links', () => {
    const $ = load(
      '<a href="https://doc.example.test?createDialogSpaceKey=OPEN">新建</a>',
    );

    expect(detectConfluenceLegacyLinkPrefix($)).toBe(
      'https://doc.example.test',
    );
  });
});
