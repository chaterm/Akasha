import { load } from 'cheerio';
import { normalizeTableColumnWidths } from './table-utils';

describe('normalizeTableColumnWidths', () => {
  it('leaves tables without explicit widths unset for content fitting', () => {
    const $ = load(
      '<table><tbody><tr><td><div class="table-wrap"><table><tbody><tr><th>授权模块</th><th>模块描述</th></tr></tbody></table></div></td></tr></tbody></table>',
    );

    normalizeTableColumnWidths($, $.root());

    expect($('table').eq(0).find('> tbody > tr > td').attr('colwidth')).toBe(
      undefined,
    );
    expect(
      $('table').eq(1).find('> tbody > tr > th').first().attr('colwidth'),
    ).toBe(undefined);
  });

  it('still derives colwidth from explicit source widths', () => {
    const $ = load(
      '<table><tbody><tr><td width="420">外层</td><td><table><tbody><tr><th style="width: 110px">模块</th><th width="260">说明</th></tr></tbody></table></td></tr></tbody></table>',
    );

    normalizeTableColumnWidths($, $.root());

    expect($('table').eq(0).find('> tbody > tr > td').first().attr('colwidth')).toBe(
      '420',
    );
    expect($('table').eq(1).find('> tbody > tr > th').first().attr('colwidth')).toBe(
      '110',
    );
    expect($('table').eq(1).find('> tbody > tr > th').last().attr('colwidth')).toBe(
      '260',
    );
  });
});
