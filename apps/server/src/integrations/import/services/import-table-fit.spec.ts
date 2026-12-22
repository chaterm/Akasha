import { load } from 'cheerio';
import { htmlToJson } from '../../../collaboration/collaboration.util';
import { fitImportedTableColumns } from '../utils/import-table-fit';
import { normalizeTableColumnWidths } from '../utils/table-utils';

function processHtml(html: string) {
  const $ = load(html);
  normalizeTableColumnWidths($, $.root());
  return fitImportedTableColumns(htmlToJson($.html() || ''));
}

function collectTables(node: any, tables: any[] = []): any[] {
  if (node?.type === 'table') tables.push(node);
  node?.content?.forEach((child: any) => collectTables(child, tables));
  return tables;
}

function rowWidths(table: any): number[][] {
  return table.content[0].content.map((cell: any) => cell.attrs.colwidth);
}

describe('imported table column fitting', () => {
  it('fits imported tables without explicit widths and opts into content fit', () => {
    const doc = processHtml(
      '<table><tbody><tr><th>状态</th><th>说明</th></tr><tr><td>通过</td><td>正常</td></tr></tbody></table>',
    );

    const [table] = collectTables(doc);
    expect(table.attrs.contentFitColumns).toBe(true);
    expect(rowWidths(table)).toEqual([[88], [88]]);
  });

  it('preserves explicit source widths instead of fitting the table', () => {
    const doc = processHtml(
      '<table><tbody><tr><td width="420">说明</td><td width="110">完成</td></tr></tbody></table>',
    );

    const [table] = collectTables(doc);
    expect(table.attrs.contentFitColumns).toBe(false);
    expect(rowWidths(table)).toEqual([[420], [110]]);
  });

  it('fits nested tables before the outer table and sizes the containing column for them', () => {
    const longText = '交付说明需包含验收结果、影响范围及回滚步骤'.repeat(2);
    const doc = processHtml(
      `<table><tbody><tr><td>外层</td><td><table><tbody><tr><th>模块</th><th>说明</th></tr><tr><td>短</td><td>${longText}</td></tr></tbody></table></td></tr></tbody></table>`,
    );

    const [outer, inner] = collectTables(doc);
    expect(inner.attrs.contentFitColumns).toBe(true);
    expect(rowWidths(inner)).toEqual([[88], [320]]);

    expect(outer.attrs.contentFitColumns).toBe(true);
    expect(rowWidths(outer)).toEqual([[88], [440]]);
  });
});
