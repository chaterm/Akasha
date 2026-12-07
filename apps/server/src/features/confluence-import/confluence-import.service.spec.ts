import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { ConfluenceImportService } from './confluence-import.service';

jest.mock('../../integrations/import/utils/import-formatter', () => ({
  formatImportHtml: jest.fn(async ({ html }) => ({ html, backlinks: [] })),
}));
jest.mock('../../integrations/import/services/import.service', () => ({
  ImportService: class ImportService {},
}));
jest.mock(
  '../../integrations/import/services/import-attachment.service',
  () => ({
    ImportAttachmentService: class ImportAttachmentService {},
  }),
);
jest.mock('../../core/page/services/page.service', () => ({
  PageService: class PageService {},
}));

describe('ConfluenceImportService page mapping persistence', () => {
  it.each([
    {
      name: 'index hierarchy path',
      files: {
        'index.html':
          '<div id="content"><ul><li><a href="10.html">页面 10</a></li></ul></div>',
        '10.html':
          '<h1 id="title-heading">空间 : 页面 10</h1><div id="main-content"><p>正文</p></div>',
      },
      sourcePageId: '10',
      title: '页面 10',
    },
    {
      name: 'flat fallback path',
      files: {
        '20.html':
          '<h1 id="title-heading">空间 : 页面 20</h1><div id="main-content"><p>正文</p></div>',
      },
      sourcePageId: '20',
      title: '页面 20',
    },
  ])('stores mappings in the same transaction for $name', async (fixture) => {
    const extractDir = await mkdtemp(path.join(tmpdir(), 'confluence-import-'));
    try {
      for (const [fileName, content] of Object.entries(fixture.files)) {
        await writeFile(path.join(extractDir, fileName), content, 'utf8');
      }

      const harness = createHarness();
      await harness.service.processConfluenceImport({
        extractDir,
        fileTask: {
          id: 'task-1',
          source: 'confluence',
          status: 'processing',
          creatorId: 'user-1',
          spaceId: 'space-1',
          workspaceId: 'workspace-1',
          metadata: {
            confluence: { spaceId: '6389822', spaceKey: 'open' },
          },
        } as never,
      });

      expect(harness.insertedPages).toHaveLength(1);
      expect(harness.insertedPages[0].id).not.toBe(fixture.sourcePageId);
      expect(harness.insertedPages[0].title).toBe(fixture.title);
      expect(harness.taskMetadata).toEqual({
        confluence: {
          spaceId: '6389822',
          spaceKey: 'open',
          commentImport: {
            detected: 0,
            imported: 0,
            matchedAuthors: 0,
            snapshotAuthors: 0,
            mappings: [],
          },
        },
        pageMappings: [
          {
            confluencePageId: fixture.sourcePageId,
            akashaPageId: harness.insertedPages[0].id,
            title: fixture.title,
            spaceKey: 'open',
            targetUrl: expect.stringContaining(
              `https://akasha.example.test/s/space-slug/p/`,
            ),
          },
        ],
      });
      expect(harness.insertedLegacyMappings).toEqual([
        expect.objectContaining({
          workspaceId: 'workspace-1',
          source: 'confluence',
          legacySpaceKey: 'open',
          legacyPageId: fixture.sourcePageId,
          legacyTitle: fixture.title,
          legacyPath: `/pages/viewpage.action?pageId=${fixture.sourcePageId}`,
          targetSpaceId: 'space-1',
          targetPageId: harness.insertedPages[0].id,
          targetUrl: expect.stringContaining(
            'https://akasha.example.test/s/space-slug/p/',
          ),
          importTaskId: 'task-1',
        }),
      ]);
      expect(harness.events).toEqual([
        'transaction:start',
        'insert:pages',
        'insert:legacyLinkMappings',
        'update:fileTasks',
        'transaction:end',
      ]);
      expect(harness.emitted).toEqual([
        [
          'page.created',
          expect.objectContaining({
            workspaceId: 'workspace-1',
            skipKnowledgeCompile: true,
          }),
        ],
      ]);
    } finally {
      await rm(extractDir, { recursive: true, force: true });
    }
  });

  it.each([true, false])(
    'imports historical comments and handles task redelivery (index=%s)',
    async (indexed) => {
      const extractDir = await mkdtemp(
        path.join(tmpdir(), 'confluence-comments-'),
      );
      const row = (id: number, author: string, html: string) =>
        '<tr><td><a name="comment-' +
        id +
        '"></a><font class="smallfont">' +
        html +
        '</font><div class="smallfont">Posted by ' +
        author +
        ' at 2026-12-04 09:08:07</div></td></tr>';
      try {
        if (indexed)
          await writeFile(
            path.join(extractDir, 'index.html'),
            '<div id="content"><ul><li><a href="cc_42.html">Test</a></li></ul></div>',
          );
        await writeFile(
          path.join(extractDir, 'cc_42.html'),
          '<main id="main-content"><p>Page body</p></main><div class="pageSection"><h2 id="comments">Comments:</h2><table>' +
            row(
              17,
              'original@example.org',
              '<pre><code>hello</code></pre><p><a href="cc_42.html">self</a></p>',
            ) +
            row(18, 'former-user', '<img src="/api/files/fixture.png">') +
            '</table></div>',
        );
        const harness = createHarness();
        const options = {
          extractDir,
          fileTask: {
            id: 'task',
            creatorId: 'importer',
            spaceId: 'space',
            workspaceId: 'workspace',
            metadata: null,
          } as never,
        };
        await harness.service.processConfluenceImport(options);
        await harness.service.processConfluenceImport(options);
        expect(harness.insertedPages).toHaveLength(1);
        expect(harness.processedHtml).not.toContain('hello');
        expect(harness.insertedComments).toHaveLength(2);
        const [first, second] = harness.insertedComments;
        expect(first).toMatchObject({
          creatorId: 'historical-user',
          createdAt: new Date('2026-12-04T01:08:07Z'),
          type: 'page',
          pageId: harness.insertedPages[0].id,
        });
        expect(JSON.stringify(first.content)).toContain('codeBlock');
        expect(JSON.stringify(first.content)).toContain('/s/space-slug/p/');
        expect(second).toMatchObject({
          creatorId: null,
          content: {
            attrs: { confluenceAuthor: 'former-user' },
            content: [expect.objectContaining({ type: 'image' })],
          },
        });
        expect(harness.taskMetadata).toMatchObject({
          confluence: {
            commentImport: {
              detected: 2,
              imported: 2,
              matchedAuthors: 1,
              snapshotAuthors: 1,
              mappings: [
                {
                  sourceCommentId: '17',
                  akashaCommentId: first.id,
                  akashaPageId: first.pageId,
                },
                {
                  sourceCommentId: '18',
                  akashaCommentId: second.id,
                  akashaPageId: second.pageId,
                },
              ],
            },
          },
        });
        expect(harness.emitted).toHaveLength(1);
      } finally {
        await rm(extractDir, { recursive: true, force: true });
      }
    },
  );

  it('identifies a malformed historical comment before consuming the page body', () => {
    const raw =
      '<div class="pageSection"><h2 id="comments"></h2><table><tr><td>' +
      '<a name="comment-18"></a><font class="smallfont"><p>Text</p></font></td></tr></table></div>';
    expect(() =>
      (createHarness().service as any).extractAndClean(raw, '42.html'),
    ).toThrow(/42.html.*comment-18/);
  });

  it('falls back to zip index.html space key when metadata is missing', async () => {
    const extractDir = await mkdtemp(path.join(tmpdir(), 'confluence-import-'));
    try {
      await writeFile(
        path.join(extractDir, 'index.html'),
        [
          '<html><body>',
          '<table>',
          '<tr><th>Key</th><td>~xuhong_yao@intsig.net</td></tr>',
          '<tr><th>Name</th><td>姚旭红</td></tr>',
          '</table>',
          '<ul><li><a href="385483223.html">姚旭红的主页</a></li></ul>',
          '</body></html>',
        ].join(''),
        'utf8',
      );
      await writeFile(
        path.join(extractDir, '385483223.html'),
        '<h1 id="title-heading">姚旭红 : 姚旭红的主页</h1><div id="main-content"><p>正文</p></div>',
        'utf8',
      );

      const harness = createHarness();
      await harness.service.processConfluenceImport({
        extractDir,
        fileTask: {
          id: 'task-1',
          source: 'confluence',
          status: 'processing',
          creatorId: 'user-1',
          spaceId: 'space-1',
          workspaceId: 'workspace-1',
          metadata: null,
        } as never,
      });

      expect(harness.insertedLegacyMappings).toEqual([
        expect.objectContaining({
          legacySpaceKey: '~xuhong_yao@intsig.net',
          legacyPageId: '385483223',
        }),
      ]);
    } finally {
      await rm(extractDir, { recursive: true, force: true });
    }
  });

  it('rolls back the import when task metadata persistence fails', async () => {
    const extractDir = await mkdtemp(path.join(tmpdir(), 'confluence-import-'));
    try {
      await writeFile(
        path.join(extractDir, '30.html'),
        '<h1 id="title-heading">空间 : 页面 30</h1><div id="main-content"><p>正文</p></div>',
        'utf8',
      );
      const harness = createHarness({ failMetadataUpdate: true });

      await expect(
        harness.service.processConfluenceImport({
          extractDir,
          fileTask: {
            id: 'task-1',
            source: 'confluence',
            status: 'processing',
            creatorId: 'user-1',
            spaceId: 'space-1',
            workspaceId: 'workspace-1',
            metadata: null,
          } as never,
        }),
      ).rejects.toThrow(/metadata write failed/);
      expect(harness.events).toContain('insert:pages');
      expect(harness.events).toContain('insert:legacyLinkMappings');
      expect(harness.events).toContain('update:fileTasks');
      expect(harness.emitted).toHaveLength(0);
    } finally {
      await rm(extractDir, { recursive: true, force: true });
    }
  });

  it('imports a title_pageId parent and keeps its numeric child subtree', async () => {
    const extractDir = await mkdtemp(path.join(tmpdir(), 'confluence-import-'));
    try {
      await writeFile(
        path.join(extractDir, 'index.html'),
        [
          '<div id="content"><ul><li>',
          '<a href="named_parent_40.html">命名父页面</a>',
          '<ul><li><a href="41.html">子页面</a></li></ul>',
          '</li></ul></div>',
        ].join(''),
        'utf8',
      );
      await writeFile(
        path.join(extractDir, 'named_parent_40.html'),
        '<h1 id="title-heading">空间 : 命名父页面</h1><div id="main-content"><p>父正文</p></div>',
        'utf8',
      );
      await writeFile(
        path.join(extractDir, '41.html'),
        '<h1 id="title-heading">空间 : 子页面</h1><div id="main-content"><p>子正文</p></div>',
        'utf8',
      );
      const harness = createHarness();

      await harness.service.processConfluenceImport({
        extractDir,
        fileTask: {
          id: 'task-1',
          source: 'confluence',
          status: 'processing',
          creatorId: 'user-1',
          spaceId: 'space-1',
          workspaceId: 'workspace-1',
          metadata: null,
        } as never,
      });

      expect(harness.insertedPages).toHaveLength(2);
      expect(
        (harness.taskMetadata as any).pageMappings.map(
          (mapping: any) => mapping.confluencePageId,
        ),
      ).toEqual(['40', '41']);
      expect(harness.insertedPages[1].parentPageId).toBe(
        harness.insertedPages[0].id,
      );
    } finally {
      await rm(extractDir, { recursive: true, force: true });
    }
  });

  it('normalizes Confluence panels before HTML parsing', async () => {
    const extractDir = await mkdtemp(path.join(tmpdir(), 'confluence-import-'));
    try {
      await writeFile(
        path.join(extractDir, 'index.html'),
        '<div id="content"><ul><li><a href="50.html">Panel page</a></li></ul></div>',
        'utf8',
      );
      await writeFile(
        path.join(extractDir, '50.html'),
        [
          '<h1 id="title-heading">Space : Panel page</h1>',
          '<div id="main-content" class="wiki-content">',
          '<div class="panel" style="border-style: dashed; border-color: red">',
          '<div class="panelHeader"><b>测试</b></div>',
          '<div class="panelContent"><p>正文</p></div>',
          '</div>',
          '</div>',
        ].join(''),
        'utf8',
      );

      const harness = createHarness();
      await harness.service.processConfluenceImport({
        extractDir,
        fileTask: {
          id: 'task-1',
          source: 'confluence',
          status: 'processing',
          creatorId: 'user-1',
          spaceId: 'space-1',
          workspaceId: 'workspace-1',
          metadata: null,
        } as never,
      });

      expect(harness.processedHtml).toContain('data-type="panel"');
      expect(harness.processedHtml).toContain('data-panel-title="测试"');
      expect(harness.processedHtml).not.toContain('class="panelHeader"');
    } finally {
      await rm(extractDir, { recursive: true, force: true });
    }
  });
});

describe('ConfluenceImportService extractAndClean script/style removal', () => {
  const clean = (html: string): string =>
    (createHarness().service as any).extractAndClean(html).cleanedHtml;

  it('unwraps self-referencing anchor links inside headings', () => {
    const raw = [
      '<html><body><div id="main-content" class="wiki-content">',
      '<h1 id="fdfadf"><a href="#fdfadf">fdfadf</a></h1>',
      '<h2 id="sec"><a href="#sec">章节</a></h2>',
      '<p>正文</p>',
      '</div></body></html>',
    ].join('');

    const out = clean(raw);

    expect(out).toContain('<h1 id="fdfadf">fdfadf</h1>');
    expect(out).toContain('<h2 id="sec">章节</h2>');
    expect(out).not.toContain('href="#fdfadf"');
    expect(out).not.toContain('href="#sec"');
  });

  it('keeps real (non-anchor) links inside headings', () => {
    const raw = [
      '<html><body><div id="main-content" class="wiki-content">',
      '<h1><a href="https://example.com">外链标题</a></h1>',
      '</div></body></html>',
    ].join('');

    const out = clean(raw);

    expect(out).toContain('href="https://example.com"');
    expect(out).toContain('外链标题');
  });

  it('strips markdown-macro injected script/style but keeps rendered content', () => {
    const raw = [
      '<html><body><div id="main-content" class="wiki-content">',
      '<h1 id="adfafa"><a href="#adfafa">adfafa</a></h1>',
      '<script>',
      'AJS.$(\'[data-macro-name="markdown"] code\').each(function(i, block) {',
      '  hljs.highlightBlock(block);',
      '});',
      '</script>',
      '<style>.hljs {display: inline;} pre > code {display: block !important;}</style>',
      '<p>正文内容</p>',
      '</div></body></html>',
    ].join('');

    const out = clean(raw);

    expect(out).not.toContain('<script');
    expect(out).not.toContain('<style');
    expect(out).not.toContain('hljs.highlightBlock');
    expect(out).not.toContain('display: inline');
    expect(out).toContain('adfafa');
    expect(out).toContain('<p>正文内容</p>');
  });
});

describe('ConfluenceImportService attachment lists', () => {
  it('keeps the visible revision and its details while retaining the historical file metadata', () => {
    const raw = `
      <div id="main-content">
        <div class="plugin_attachments_container">
          <table class="attachments">
            <tr class="attachment-row" data-attachment-id="12">
              <td><a class="filename" href="/download/attachments/10/Report.xlsx?api=v2"
                data-filename="Report.xlsx">Report.xlsx</a>
                <span class="attachment-comment">Revised figures</span></td>
              <td class="modified-column"><span>2025-03-28</span> by <a>Editor</a></td>
            </tr>
            <tr class="attachment-summary hidden"><td>Hidden details</td></tr>
          </table>
          <form><img src="images/icons/wait.gif"></form>
        </div>
        <p>Page content</p>
      </div>
      <div class="greybox">
        <a href="attachments/10/11.xlsx">Report.xlsx</a><br>
        <a href="attachments/10/12.xlsx">Report.xlsx</a><br>
        <a href="attachments/10/13.pdf">Other.pdf</a>
      </div>`;
    const { cleanedHtml, pageAttachments } = (
      createHarness().service as any
    ).extractAndClean(raw);

    expect(cleanedHtml).toContain('data-type="fileList"');
    expect(cleanedHtml).toContain(
      'data-attachment-url="attachments/10/12.xlsx"',
    );
    expect(cleanedHtml).toContain('data-attachment-modified-at="2025-03-28"');
    expect(cleanedHtml).toContain('data-attachment-modified-by="Editor"');
    expect(cleanedHtml).toContain('data-attachment-comment="Revised figures"');
    expect(cleanedHtml).toContain('<p>Page content</p>');
    expect(cleanedHtml).not.toMatch(/11\.xlsx|Hidden details|wait\.gif/);
    expect(
      pageAttachments.map(({ href, includeInBody }) => [href, includeInBody]),
    ).toEqual([
      ['attachments/10/11.xlsx', false],
      ['attachments/10/12.xlsx', false],
      ['attachments/10/13.pdf', undefined],
    ]);
  });
});

describe('ConfluenceImportService materializeDataUriImages', () => {
  const PNG_1X1 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  it('writes a data-uri image to disk and rewrites src to a relative path', async () => {
    const extractDir = await mkdtemp(
      path.join(tmpdir(), 'confluence-datauri-'),
    );
    try {
      const candidates = new Map<string, string>();
      const input = `<p><img src="data:image/png;base64,${PNG_1X1}"/></p>`;
      const svc = createHarness().service as any;

      const out = await svc.materializeDataUriImages(
        input,
        extractDir,
        candidates,
      );

      expect(out).toMatch(/src="inline-images\/[0-9a-f-]+\.png"/);
      expect(out).not.toContain('data:image');
      expect(candidates.size).toBe(1);
      const [rel, abs] = [...candidates.entries()][0];
      expect(rel).toMatch(/^inline-images\//);
      const stat = await import('node:fs/promises').then((m) => m.stat(abs));
      expect(stat.size).toBeGreaterThan(0);
    } finally {
      await rm(extractDir, { recursive: true, force: true });
    }
  });

  it('unwraps the roadmap-macro-view container around the image', async () => {
    const extractDir = await mkdtemp(
      path.join(tmpdir(), 'confluence-datauri-'),
    );
    try {
      const candidates = new Map<string, string>();
      const input = `<div class="roadmap-macro-view"><img src="data:image/png;base64,${PNG_1X1}"/></div>`;
      const svc = createHarness().service as any;

      const out = await svc.materializeDataUriImages(
        input,
        extractDir,
        candidates,
      );

      expect(out).not.toContain('roadmap-macro-view');
      expect(out).toMatch(/<img src="inline-images\//);
    } finally {
      await rm(extractDir, { recursive: true, force: true });
    }
  });

  it('leaves html without data-uri images untouched', async () => {
    const extractDir = await mkdtemp(
      path.join(tmpdir(), 'confluence-datauri-'),
    );
    try {
      const candidates = new Map<string, string>();
      const input = '<p>普通段落</p><img src="attachments/x.png"/>';
      const svc = createHarness().service as any;

      const out = await svc.materializeDataUriImages(
        input,
        extractDir,
        candidates,
      );

      expect(out).toBe(input);
      expect(candidates.size).toBe(0);
    } finally {
      await rm(extractDir, { recursive: true, force: true });
    }
  });
});

describe('ConfluenceImportService stripDynamicMacros', () => {
  const strip = (html: string): string =>
    (createHarness().service as any).stripDynamicMacros(html);

  it('removes the popular-labels list and heatmap views', () => {
    const input = [
      '<p>正文前</p>',
      '<div class="heatmap"><ul><li><a class="label" href="/label/x">x</a></li></ul></div>',
      '<ul class="popularlabels-list"><li class="popularlabel"><a class="label" href="/labels/viewlabel.action?ids=1">周报</a></li></ul>',
      '<p>正文后</p>',
    ].join('');

    const out = strip(input);

    expect(out).not.toContain('popularlabels-list');
    expect(out).not.toContain('heatmap');
    expect(out).not.toContain('viewlabel.action');
    expect(out).toContain('<p>正文前</p>');
    expect(out).toContain('<p>正文后</p>');
  });

  it('removes the toc-macro container but keeps sibling body content', () => {
    const input = [
      '<div class="toc-macro rbtoc123"><ul class="toc-indentation"></ul></div>',
      '<p>大方阿凡达发</p>',
      '<p>adfaf</p>',
    ].join('');

    const out = strip(input);

    expect(out).not.toContain('toc-macro');
    expect(out).not.toContain('toc-indentation');
    expect(out).toContain('<p>大方阿凡达发</p>');
    expect(out).toContain('<p>adfaf</p>');
  });

  it('removes the livesearch search-macro form', () => {
    const input = [
      '<p>前</p>',
      '<div class="search-macro search-macro-medium">',
      '<form name="livesearchForm" method="POST" action="/dosearchsite.action">',
      '<input class="text" type="text" name="queryString"/>',
      '<button type="submit" class="search-macro-button">搜索</button>',
      '</form></div>',
      '<p>后</p>',
    ].join('');

    const out = strip(input);

    expect(out).not.toContain('search-macro');
    expect(out).not.toContain('livesearchForm');
    expect(out).not.toContain('dosearchsite.action');
    expect(out).toContain('<p>前</p>');
    expect(out).toContain('<p>后</p>');
  });

  it('leaves html without dynamic macros unchanged', () => {
    const input = '<p>普通段落</p>';
    const out = strip(input);
    expect(out).toBe(input);
  });
});

describe('ConfluenceImportService transformSectionMacros', () => {
  const transform = (html: string): string =>
    (createHarness().service as any).transformSectionMacros(html);

  it('unwraps a single-column section macro, keeping the content', () => {
    const input =
      '<div class="sectionMacro"><div class="sectionMacroRow"><p>挨打发放</p></div></div>';

    const out = transform(input);

    expect(out).toContain('<p>挨打发放</p>');
    expect(out).not.toContain('sectionMacro');
    expect(out).not.toContain('sectionMacroRow');
  });

  it('unwraps a multi-column section, flattening columns into ordered blocks', () => {
    const input = [
      '<div class="sectionMacro"><div class="sectionMacroRow">',
      '<div class="columnMacro"><p>左栏</p></div>',
      '<div class="columnMacro"><p>右栏</p></div>',
      '</div></div>',
    ].join('');

    const out = transform(input);

    expect(out).toContain('<p>左栏</p>');
    expect(out).toContain('<p>右栏</p>');
    expect(out).not.toContain('sectionMacro');
    expect(out).not.toContain('columnMacro');
    expect(out.indexOf('左栏')).toBeLessThan(out.indexOf('右栏'));
  });

  it('leaves html without section macros unchanged', () => {
    const input = '<p>普通段落</p>';
    const out = transform(input);
    expect(out).toBe(input);
  });
});

describe('ConfluenceImportService transformMermaidMacros', () => {
  const transform = (html: string): string =>
    (createHarness().service as any).transformMermaidMacros(html);

  it('converts a mermaid div into a language-mermaid code block', () => {
    const input =
      '<div class="mermaid" style="overflow-x: auto; width: 100%">\nflowchart TD\n    A[开始] --> B[结束]\n</div>';

    const out = transform(input);

    expect(out).toContain('<code class="language-mermaid">');
    expect(out).toContain('flowchart TD');
    expect(out).toContain('A[开始] --&gt; B[结束]');
    expect(out).not.toContain('class="mermaid"');
  });

  it('preserves multi-line mermaid source and strips leading newline', () => {
    const input =
      "<div class=\"mermaid\">\n%%{init: {'theme':'default'}}%%\nflowchart TD\n    A --> B\n    B --> C\n</div>";

    const out = transform(input);

    expect(out).toContain("%%{init: {'theme':'default'}}%%");
    expect(out).toContain('A --&gt; B');
    expect(out).toContain('B --&gt; C');
    expect(out).toMatch(/<code class="language-mermaid">%%\{init/);
  });

  it('removes an empty mermaid div', () => {
    const input = '<div class="mermaid">\n   \n</div>';
    const out = transform(input);
    expect(out).not.toContain('class="mermaid"');
    expect(out).not.toContain('language-mermaid');
  });

  it('leaves html without mermaid unchanged in structure', () => {
    const input = '<p>普通段落</p>';
    const out = transform(input);
    expect(out).toContain('<p>普通段落</p>');
    expect(out).not.toContain('mermaid');
  });
});

describe('ConfluenceImportService transformNoformatMacros', () => {
  const transform = (html: string): string =>
    (createHarness().service as any).transformNoformatMacros(html);

  it('converts a paneled noformat macro into a plaintext code block', () => {
    const input = [
      '<div class="preformatted panel" style="border-width: 1px;">',
      '<div class="preformattedContent panelContent">',
      '<pre>line1\nline2</pre>',
      '</div></div>',
    ].join('');

    const out = transform(input);

    expect(out).toContain('<code class="language-plaintext">');
    expect(out).toContain('line1\nline2');
    expect(out).not.toContain('preformatted');
    expect(out).not.toContain('panelContent');
  });

  it('converts a bare (nopanel) pre into a plaintext code block', () => {
    const input = '<pre>raw\ntext</pre>';

    const out = transform(input);

    expect(out).toContain('<code class="language-plaintext">');
    expect(out).toContain('raw\ntext');
  });

  it('does not touch a pre that already has a code child (code macro output)', () => {
    const input = '<pre><code class="language-java">int a = 1;</code></pre>';

    const out = transform(input);

    expect(out).toContain('language-java');
    expect(out).toContain('int a = 1;');
    expect(out.match(/<code/g)).toHaveLength(1);
  });

  it('handles both paneled and bare noformat in one document', () => {
    const input = [
      '<div class="preformatted panel"><div class="preformattedContent panelContent">',
      '<pre>paneled</pre></div></div>',
      '<pre>bare</pre>',
    ].join('');

    const out = transform(input);

    expect(out.match(/<code class="language-plaintext">/g)).toHaveLength(2);
    expect(out).toContain('paneled');
    expect(out).toContain('bare');
    expect(out).not.toContain('preformatted');
  });

  it('leaves html without noformat unchanged in structure', () => {
    const input = '<p>普通段落</p>';
    const out = transform(input);
    expect(out).toContain('<p>普通段落</p>');
    expect(out).not.toContain('<pre>');
  });
});

describe('ConfluenceImportService transformExpandMacros', () => {
  const transform = (html: string): string =>
    (createHarness().service as any).transformExpandMacros(html);

  it('converts an expand macro into a details/summary/detailsContent block', () => {
    const input = [
      '<div id="expander-123" class="expand-container">',
      '<div class="expand-control"><span class="expand-control-text">点击展开</span></div>',
      '<div class="expand-content expand-hidden"><p>隐藏正文</p></div>',
      '</div>',
    ].join('');

    const out = transform(input);

    expect(out).toMatch(/<details open="?"?>/);
    expect(out).toContain('<summary>点击展开</summary>');
    expect(out).toContain('<div data-type="detailsContent">');
    expect(out).toContain('<p>隐藏正文</p>');
    expect(out).not.toContain('expand-container');
    expect(out).not.toContain('expand-content');
  });

  it('falls back to a default summary when control text is empty', () => {
    const input = [
      '<div class="expand-container">',
      '<div class="expand-control"><span class="expand-control-text">   </span></div>',
      '<div class="expand-content"><p>正文</p></div>',
      '</div>',
    ].join('');

    const out = transform(input);

    expect(out).toContain('<summary>Details</summary>');
    expect(out).toContain('<p>正文</p>');
  });

  it('handles nested expand macros from inside out', () => {
    const input = [
      '<div class="expand-container">',
      '<div class="expand-control"><span class="expand-control-text">外层</span></div>',
      '<div class="expand-content">',
      '<p>外层正文</p>',
      '<div class="expand-container">',
      '<div class="expand-control"><span class="expand-control-text">内层</span></div>',
      '<div class="expand-content"><p>内层正文</p></div>',
      '</div>',
      '</div>',
      '</div>',
    ].join('');

    const out = transform(input);

    expect(out.match(/<details/g)).toHaveLength(2);
    expect(out).toContain('<summary>外层</summary>');
    expect(out).toContain('<summary>内层</summary>');
    expect(out).toContain('<p>外层正文</p>');
    expect(out).toContain('<p>内层正文</p>');
    expect(out).not.toContain('expand-container');
  });

  it('leaves html without expand macros unchanged in structure', () => {
    const input = '<p>普通段落</p>';
    const out = transform(input);
    expect(out).toContain('<p>普通段落</p>');
    expect(out).not.toContain('details');
  });
});

describe('ConfluenceImportService transformInfoMacros', () => {
  const transform = (html: string): string =>
    (createHarness().service as any).transformInfoMacros(html);

  it.each([
    { suffix: 'tip', type: 'success' },
    { suffix: 'information', type: 'info' },
    { suffix: 'note', type: 'warning' },
    { suffix: 'warning', type: 'danger' },
  ])(
    'maps confluence-information-macro-$suffix to callout type $type',
    ({ suffix, type }) => {
      const input = [
        `<div class="confluence-information-macro confluence-information-macro-${suffix}">`,
        '<span class="aui-icon aui-icon-small"></span>',
        '<div class="confluence-information-macro-body"><p>正文内容</p></div>',
        '</div>',
      ].join('');

      const out = transform(input);

      expect(out).toContain('data-type="callout"');
      expect(out).toContain(`data-callout-type="${type}"`);
      expect(out).toContain('<p>正文内容</p>');
      expect(out).not.toContain('confluence-information-macro');
      expect(out).not.toContain('aui-icon');
    },
  );

  it('unknown macro suffix falls back to info type', () => {
    const input = [
      '<div class="confluence-information-macro confluence-information-macro-unknown">',
      '<div class="confluence-information-macro-body"><p>正文</p></div>',
      '</div>',
    ].join('');

    const out = transform(input);

    expect(out).toContain('data-callout-type="info"');
    expect(out).toContain('<p>正文</p>');
  });

  it('converts the title parameter into a bold first paragraph', () => {
    const input = [
      '<div class="confluence-information-macro confluence-information-macro-note">',
      '<span class="aui-icon"></span>',
      '<p class="title">重要提醒</p>',
      '<div class="confluence-information-macro-body"><p>正文</p></div>',
      '</div>',
    ].join('');

    const out = transform(input);

    expect(out).toContain('data-callout-type="warning"');
    expect(out).toContain('<strong>重要提醒</strong>');
    expect(out).toContain('<p>正文</p>');
    expect(out.indexOf('重要提醒')).toBeLessThan(out.indexOf('正文'));
    expect(out).not.toContain('class="title"');
  });

  it('handles a macro without an explicit body wrapper', () => {
    const input = [
      '<div class="confluence-information-macro confluence-information-macro-tip">',
      '<span class="aui-icon"></span>',
      '<p>裸正文</p>',
      '</div>',
    ].join('');

    const out = transform(input);

    expect(out).toContain('data-callout-type="success"');
    expect(out).toContain('<p>裸正文</p>');
    expect(out).not.toContain('aui-icon');
  });

  it('leaves html without info macros unchanged in structure', () => {
    const input = '<p>普通段落</p>';
    const out = transform(input);
    expect(out).toContain('<p>普通段落</p>');
    expect(out).not.toContain('callout');
  });
});

describe('ConfluenceImportService transformStatusMacros', () => {
  const transform = (html: string): string =>
    (createHarness().service as any).transformStatusMacros(html);

  it.each([
    { aui: 'aui-lozenge-success', color: 'green' },
    { aui: 'aui-lozenge-error', color: 'red' },
    { aui: 'aui-lozenge-current', color: 'blue' },
    { aui: 'aui-lozenge-moved', color: 'yellow' },
    { aui: 'aui-lozenge-complete', color: 'gray' },
  ])('maps $aui to data-color $color', ({ aui, color }) => {
    const input = `<p>状态:<span class="status-macro aui-lozenge ${aui}">已完成</span></p>`;

    const out = transform(input);

    expect(out).toContain('data-type="status"');
    expect(out).toContain(`data-color="${color}"`);
    expect(out).toContain('>已完成</span>');
    expect(out).not.toContain('aui-lozenge');
    expect(out).not.toContain('status-macro');
  });

  it('defaults to gray when no type modifier class is present', () => {
    const input = '<span class="status-macro aui-lozenge">草稿</span>';

    const out = transform(input);

    expect(out).toContain('data-type="status"');
    expect(out).toContain('data-color="gray"');
    expect(out).toContain('>草稿</span>');
  });

  it('keeps the status inline within surrounding text', () => {
    const input =
      '<p>前 <span class="aui-lozenge aui-lozenge-success">OK</span> 后</p>';

    const out = transform(input);

    expect(out).toContain('data-type="status"');
    expect(out).toContain('前 ');
    expect(out).toContain(' 后');
    expect(out).toContain('>OK</span>');
  });

  it('converts multiple status macros in one document', () => {
    const input = [
      '<span class="aui-lozenge aui-lozenge-success">完成</span>',
      '<span class="aui-lozenge aui-lozenge-error">失败</span>',
    ].join('');

    const out = transform(input);

    expect(out.match(/data-type="status"/g)).toHaveLength(2);
    expect(out).toContain('data-color="green"');
    expect(out).toContain('data-color="red"');
    expect(out).not.toContain('aui-lozenge');
  });

  it('leaves html without status macros unchanged in structure', () => {
    const input = '<p>普通段落</p>';
    const out = transform(input);
    expect(out).toContain('<p>普通段落</p>');
    expect(out).not.toContain('data-type="status"');
  });
});

function createHarness({ failMetadataUpdate = false } = {}) {
  const insertedComments: Record<string, any>[] = [];
  const insertedPages: Record<string, any>[] = [];
  const insertedLegacyMappings: Record<string, any>[] = [];
  const emitted: unknown[] = [];
  const events: string[] = [];
  let taskMetadata: unknown;
  let processedHtml = '';

  const trx = {
    selectFrom(table: string) {
      return {
        select() {
          return this;
        },
        where() {
          return this;
        },
        forUpdate() {
          return this;
        },
        async executeTakeFirstOrThrow() {
          return { metadata: taskMetadata };
        },
        async executeTakeFirst() {
          return table === 'users' ? { id: 'historical-user' } : undefined;
        },
      };
    },
    insertInto(table: string) {
      return {
        values(value: Record<string, any>) {
          if (table === 'comments') insertedComments.push(value);
          if (table === 'pages') {
            insertedPages.push(value);
            events.push('insert:pages');
          }
          if (table === 'legacyLinkMappings') {
            const rows = Array.isArray(value) ? value : [value];
            insertedLegacyMappings.push(...rows);
            events.push('insert:legacyLinkMappings');
          }
          return this;
        },
        async executeTakeFirstOrThrow() {
          return {};
        },
        onConflict() {
          return this;
        },
        async execute() {
          return [];
        },
      };
    },
    updateTable(table: string) {
      return {
        set(value: Record<string, any>) {
          if (table === 'fileTasks') {
            taskMetadata = value.metadata;
            events.push('update:fileTasks');
          }
          return this;
        },
        where() {
          return this;
        },
        async execute() {
          if (failMetadataUpdate) throw new Error('metadata write failed');
          return [];
        },
      };
    },
  };

  const db = {
    selectFrom() {
      return {
        select() {
          return this;
        },
        where() {
          return this;
        },
        async executeTakeFirst() {
          return { slug: 'space-slug' };
        },
      };
    },
    transaction() {
      return {
        async execute(callback: (transaction: unknown) => Promise<unknown>) {
          events.push('transaction:start');
          const result = await callback(trx);
          events.push('transaction:end');
          return result;
        },
      };
    },
  };

  const importService = {
    async processHTML(html: string) {
      processedHtml = html;
      return { type: 'doc', content: [{ type: 'paragraph', content: [] }] };
    },
    extractTitleAndRemoveHeading(value: any) {
      return { title: null, prosemirrorJson: value };
    },
    async createYdoc() {
      return Buffer.from('ydoc');
    },
  };
  const service = new ConfluenceImportService(
    importService as never,
    { processAttachments: async ({ html }: { html: string }) => html } as never,
    { nextPagePosition: async () => 'a0' } as never,
    { insertBacklink: async () => undefined } as never,
    { getAppUrl: () => 'https://akasha.example.test' } as never,
    db as never,
    { emit: (...args: unknown[]) => emitted.push(args) } as never,
  );

  return {
    service,
    insertedPages,
    insertedLegacyMappings,
    insertedComments,
    emitted,
    events,
    get taskMetadata() {
      return taskMetadata;
    },
    get processedHtml() {
      return processedHtml;
    },
  };
}
