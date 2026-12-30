import { BadRequestException, Logger } from '@nestjs/common';
import type { JSONContent } from '@tiptap/core';
import { jsonToNode } from './collaboration.util';
import {
  legacyNormalizeOptions,
  normalizeEditorDocument,
  normalizeEditorNode,
} from './content-validation';

describe('strict editor content validation', () => {
  beforeEach(() =>
    jest.spyOn(Logger, 'warn').mockImplementation(() => undefined),
  );
  afterEach(() => jest.restoreAllMocks());

  const paragraph = (text: string): JSONContent => ({
    type: 'paragraph',
    content: [{ type: 'text', text }],
  });

  it('keeps API limits separate from bounded collaborative snapshots', () => {
    const doc = (size: number) => ({
      type: 'doc',
      content: [paragraph('a'.repeat(size))],
    });
    const options = { collaborativeSnapshot: true };
    expect(() => normalizeEditorDocument(doc(1_000_000))).toThrow(
      BadRequestException,
    );
    expect(() =>
      normalizeEditorDocument(doc(1_000_000), options),
    ).not.toThrow();
    expect(() => normalizeEditorDocument(doc(5_000_000), options)).toThrow(
      BadRequestException,
    );
  });

  it('adds schema defaults without mutating the caller snapshot', () => {
    const input: JSONContent = { type: 'doc', content: [paragraph('正文')] };
    const snapshot = structuredClone(input);
    const result = normalizeEditorDocument(input);
    expect(input).toEqual(snapshot);
    expect(result.content[0].attrs).toEqual(
      expect.objectContaining({ textAlign: null }),
    );
    expect(result.content[0].content[0].text).toBe('正文');
  });

  it('rejects an unknown node instead of unwrapping it like jsonToNode does', () => {
    const input: JSONContent = {
      type: 'doc',
      content: [{ type: 'callOut', content: [paragraph('风险')] }],
    };
    const parserInput = structuredClone(input);
    expect(jsonToNode(parserInput).toJSON().content[0].type).toBe('paragraph');
    expect(() => normalizeEditorDocument(input)).toThrow(BadRequestException);
  });

  it('reports the unknown node type in the error details', () => {
    const input: JSONContent = { type: 'doc', content: [{ type: 'bogus' }] };
    try {
      normalizeEditorDocument(input);
      throw new Error('expected a rejection');
    } catch (error: any) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.getResponse()).toEqual(
        expect.objectContaining({ code: 'INVALID_CONTENT' }),
      );
    }
  });

  it('validates a standalone block that is not valid directly under doc', () => {
    const row: JSONContent = {
      type: 'tableRow',
      content: [
        {
          type: 'tableCell',
          attrs: { colspan: 1, rowspan: 1, colwidth: [120] },
          content: [paragraph('单元格')],
        },
      ],
    };
    const result = normalizeEditorNode(row);
    expect(result.type).toBe('tableRow');
    expect(result.content[0].attrs.colwidth).toEqual([120]);
  });

  it('keeps explicit table and status attributes', () => {
    const cell: JSONContent = {
      type: 'tableCell',
      attrs: { colspan: 2, rowspan: 1, colwidth: [200, 110] },
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'status', attrs: { text: '待确认', color: 'gray' } },
          ],
        },
      ],
    };
    const result = normalizeEditorNode(cell);
    expect(result.attrs).toEqual(
      expect.objectContaining({ colspan: 2, colwidth: [200, 110] }),
    );
    expect(result.content[0].content[0].attrs).toEqual(
      expect.objectContaining({ text: '待确认', color: 'gray' }),
    );
  });

  it('accepts the editor node types the Skill documents', () => {
    const types: JSONContent[] = [
      {
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: 'H' }],
      },
      {
        type: 'callout',
        attrs: { type: 'warning' },
        content: [paragraph('注意')],
      },
      {
        type: 'taskList',
        content: [
          {
            type: 'taskItem',
            attrs: { checked: false },
            content: [paragraph('待办')],
          },
        ],
      },
      { type: 'mathInline', attrs: { text: 'x^2' } },
      { type: 'pageBreak' },
    ];
    for (const node of types) {
      expect(normalizeEditorNode(node).type).toBe(node.type);
    }
  });

  it('rejects an attribute the schema does not know, instead of dropping it', () => {
    expect(() =>
      normalizeEditorNode({ type: 'mathInline', attrs: { katex: 'x^2' } }),
    ).toThrow(BadRequestException);
  });

  it('rejects a non-doc root for document normalization', () => {
    expect(() => normalizeEditorDocument(paragraph('x'))).toThrow(
      BadRequestException,
    );
  });

  it('rejects content that exceeds the node budget', () => {
    const content = Array.from({ length: 31_000 }, () => paragraph('x'));
    expect(() => normalizeEditorDocument({ type: 'doc', content })).toThrow(
      BadRequestException,
    );
  });

  it('rejects internal layout nodes directly under the document', () => {
    expect(() =>
      normalizeEditorDocument({
        type: 'doc',
        content: [{ type: 'column', content: [paragraph('x')] }],
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeEditorDocument({
        type: 'doc',
        content: [{ type: 'detailsContent', content: [paragraph('x')] }],
      }),
    ).toThrow(BadRequestException);
  });

  it.each(['panel', 'column', 'detailsContent'])(
    'rejects database inside %s',
    (container) => {
      const content =
        container === 'column'
          ? [
              {
                type: 'columns',
                content: [{ type: 'column', content: [{ type: 'database' }] }],
              },
            ]
          : [
              {
                type: container,
                content: [{ type: 'database' }],
              },
            ];
      expect(() => normalizeEditorDocument({ type: 'doc', content })).toThrow(
        BadRequestException,
      );
    },
  );

  it('rejects container nesting deeper than three levels', () => {
    let content: JSONContent = paragraph('x');
    for (let index = 0; index < 4; index += 1) {
      content = { type: 'panel', content: [content] };
    }

    expect(() =>
      normalizeEditorDocument({ type: 'doc', content: [content] }),
    ).toThrow(BadRequestException);
  });

  it('rejects table nesting deeper than three levels', () => {
    const table = (content: JSONContent): JSONContent => ({
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [{ type: 'tableCell', content: [content] }],
        },
      ],
    });
    let content: JSONContent = paragraph('x');
    for (let index = 0; index < 4; index += 1) {
      content = table(content);
    }

    expect(() =>
      normalizeEditorDocument({ type: 'doc', content: [content] }),
    ).toThrow(BadRequestException);
  });

  it('can preserve legacy over-depth content when explicitly allowed', () => {
    let content: JSONContent = paragraph('历史内容');
    for (let index = 0; index < 4; index += 1) {
      content = { type: 'panel', content: [content] };
    }

    expect(
      normalizeEditorDocument(
        { type: 'doc', content: [content] },
        { allowNestingViolation: true },
      ).content,
    ).toHaveLength(1);
  });

  it('allows embeds but rejects nested callouts in a callout', () => {
    const withEmbed = normalizeEditorDocument({
      type: 'doc',
      content: [
        {
          type: 'callout',
          content: [{ type: 'embed', attrs: { provider: 'iframe' } }],
        },
      ],
    });
    expect(withEmbed.content[0].content[0].type).toBe('embed');

    const nestedCallout = {
      type: 'doc' as const,
      content: [
        {
          type: 'callout',
          content: [{ type: 'callout', content: [paragraph('x')] }],
        },
      ],
    };
    expect(() => normalizeEditorDocument(nestedCallout)).toThrow(
      BadRequestException,
    );
    expect(
      normalizeEditorDocument(nestedCallout, {
        allowStructuralViolation: true,
      }).content,
    ).toHaveLength(1);
  });

  it('does not limit details nesting depth', () => {
    let content: JSONContent = paragraph('x');
    for (let index = 0; index < 5; index += 1) {
      content = {
        type: 'details',
        attrs: { open: false },
        content: [
          { type: 'detailsSummary', content: [{ type: 'text', text: 's' }] },
          { type: 'detailsContent', content: [content] },
        ],
      };
    }
    const result = normalizeEditorDocument({ type: 'doc', content: [content] });
    expect(result.content[0].type).toBe('details');
  });

  it('rejects page-level blocks outside the document root or a toggle body', () => {
    expect(() =>
      normalizeEditorDocument({
        type: 'doc',
        content: [{ type: 'callout', content: [{ type: 'subpages' }] }],
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeEditorDocument({
        type: 'doc',
        content: [{ type: 'panel', content: [{ type: 'toc' }] }],
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeEditorDocument({
        type: 'doc',
        content: [
          {
            type: 'table',
            content: [
              {
                type: 'tableRow',
                content: [
                  { type: 'tableCell', content: [{ type: 'fileList' }] },
                ],
              },
            ],
          },
        ],
      }),
    ).toThrow(BadRequestException);
  });

  it('allows page-level blocks inside a toggle body', () => {
    const result = normalizeEditorDocument({
      type: 'doc',
      content: [
        {
          type: 'details',
          content: [
            { type: 'detailsSummary', content: [{ type: 'text', text: 's' }] },
            {
              type: 'detailsContent',
              content: [
                { type: 'subpages' },
                { type: 'toc' },
                { type: 'fileList' },
              ],
            },
          ],
        },
      ],
    });
    expect(
      result.content[0].content[1].content?.map((node) => node.type),
    ).toEqual(['subpages', 'toc', 'fileList']);
  });

  it('can preserve a legacy nested subpages block when explicitly allowed', () => {
    expect(
      normalizeEditorDocument(
        {
          type: 'doc',
          content: [{ type: 'callout', content: [{ type: 'subpages' }] }],
        },
        { allowStructuralViolation: true },
      ).content,
    ).toHaveLength(1);
  });

  it('allows page breaks inside containers', () => {
    const result = normalizeEditorDocument({
      type: 'doc',
      content: [{ type: 'callout', content: [{ type: 'pageBreak' }] }],
    });
    expect(result.content[0].content[0].type).toBe('pageBreak');
  });

  it('derives legacy allowances from the existing page content', () => {
    expect(
      legacyNormalizeOptions({ type: 'doc', content: [paragraph('x')] }),
    ).toEqual({
      allowNestingViolation: false,
      allowStructuralViolation: false,
    });

    let deep: JSONContent = paragraph('x');
    for (let index = 0; index < 4; index += 1) {
      deep = { type: 'panel', content: [deep] };
    }
    expect(legacyNormalizeOptions({ type: 'doc', content: [deep] })).toEqual({
      allowNestingViolation: true,
      allowStructuralViolation: false,
    });

    expect(
      legacyNormalizeOptions({
        type: 'doc',
        content: [{ type: 'callout', content: [{ type: 'toc' }] }],
      }),
    ).toEqual({
      allowNestingViolation: false,
      allowStructuralViolation: true,
    });
  });
});
