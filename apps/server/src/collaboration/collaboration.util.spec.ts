import { addUniqueIdsToDoc, ADDRESSABLE_NODE_TYPES } from '@docmost/editor-ext';
import type { JSONContent } from '@tiptap/core';
import { generateJSON } from '../common/helpers/prosemirror/html';
import {
  isOnlyAutomaticIdFill,
  isSameDocIgnoringIds,
  tiptapExtensions,
} from './collaboration.util';

const ID_TYPES: string[] = [...ADDRESSABLE_NODE_TYPES];

function collectNodes(node: JSONContent, found: JSONContent[] = []) {
  found.push(node);
  node.content?.forEach((child) => collectNodes(child, found));
  return found;
}

const nodesOfType = (doc: JSONContent, types: string[]) =>
  collectNodes(doc).filter((node) => types.includes(node.type));

const withoutIds = (doc: JSONContent) =>
  JSON.parse(
    JSON.stringify(doc, (key, value) => (key === 'id' ? null : value)),
  );

describe('addUniqueIdsToDoc', () => {
  const html = [
    '<h2>Title</h2>',
    '<p>Text with <strong>bold</strong> and <a href="https://example.com">a link</a></p>',
    '<ul><li><p>Item</p><ul><li><p>Nested item</p></li></ul></li></ul>',
    '<table><tbody><tr><td><p>Cell</p></td></tr></tbody></table>',
    '<blockquote><p>Quote</p></blockquote>',
    '<pre><code>const code = true;</code></pre>',
    '<hr>',
  ].join('');
  const doc = generateJSON(html, tiptapExtensions);

  it('keeps a nested table inside a table cell instead of converting it to a blockquote', () => {
    const nested = generateJSON(
      '<table><tbody><tr><td>外层</td><td><div class="table-wrap"><table><tbody><tr><th>授权模块</th><th>模块描述</th></tr><tr><td>v2_taxi_ticket</td><td>v2_出租车发票</td></tr></tbody></table></div></td></tr></tbody></table>',
      tiptapExtensions,
    );
    const outerCell = nested.content?.[0]?.content?.[0]?.content?.[1];

    expect(outerCell?.content?.some((node) => node.type === 'table')).toBe(
      true,
    );
    expect(outerCell?.content?.some((node) => node.type === 'blockquote')).toBe(
      false,
    );
  });

  it('gives every addressable block an id, at any depth', () => {
    const result = addUniqueIdsToDoc(doc, tiptapExtensions);

    const nodes = nodesOfType(result, ID_TYPES);
    expect(nodes).toHaveLength(14);
    nodes.forEach((node) => expect(node.attrs.id).toEqual(expect.any(String)));
    expect([...new Set(nodes.map((node) => node.type))].sort()).toEqual([
      'blockquote',
      'bulletList',
      'codeBlock',
      'heading',
      'horizontalRule',
      'listItem',
      'paragraph',
      'table',
    ]);
  });

  it('gives every node a different id', () => {
    const result = addUniqueIdsToDoc(doc, tiptapExtensions);

    const ids = nodesOfType(result, ID_TYPES).map((node) => node.attrs.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps an id that is already there', () => {
    const withId = JSON.parse(JSON.stringify(doc));
    nodesOfType(withId, ['heading'])[0].attrs.id = 'existing-id';

    const result = addUniqueIdsToDoc(withId, tiptapExtensions);

    expect(nodesOfType(result, ['heading'])[0].attrs.id).toBe('existing-id');
  });

  it('leaves everything else in the document as it was', () => {
    const result = addUniqueIdsToDoc(doc, tiptapExtensions);

    expect(withoutIds(result)).toEqual(withoutIds(doc));
  });

  it('adds no id to table cells, rows or text, which are addressed by position', () => {
    const result = addUniqueIdsToDoc(doc, tiptapExtensions);

    const others = collectNodes(result).filter(
      (node) => !ID_TYPES.includes(node.type),
    );
    expect([...new Set(others.map((node) => node.type))].sort()).toEqual([
      'doc',
      'tableCell',
      'tableRow',
      'text',
    ]);
    others.forEach((node) => expect(node.attrs?.id).toBeUndefined());
  });

  it('does not change the document it is given', () => {
    const input = generateJSON(html, tiptapExtensions);
    const before = JSON.stringify(input);

    addUniqueIdsToDoc(input, tiptapExtensions);

    expect(JSON.stringify(input)).toBe(before);
  });

  it('throws when the UniqueID extension is missing', () => {
    const extensions = tiptapExtensions.filter(
      (extension) => extension.name !== 'uniqueID',
    );

    expect(() => addUniqueIdsToDoc(doc, extensions)).toThrow(
      'UniqueID extension not found',
    );
  });

  it('handles a very long document in well under a second', () => {
    const longDoc = {
      type: 'doc',
      content: Array.from({ length: 10000 }, () => ({
        type: 'paragraph',
        content: [{ type: 'text', text: 'a' }],
      })),
    };

    const started = performance.now();
    const result = addUniqueIdsToDoc(longDoc, tiptapExtensions);
    const elapsed = performance.now() - started;

    expect(nodesOfType(result, ['paragraph'])).toHaveLength(10000);
    expect(elapsed).toBeLessThan(1000);
  });
});

describe('isOnlyAutomaticIdFill', () => {
  it('ignores schema default attribute differences when detecting ID fills', () => {
    const oldDoc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { id: null, indent: 0, textAlign: null },
          content: [{ type: 'text', text: 'same body' }],
        },
      ],
    };
    const newDoc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'abcdefghijkl', indent: 0 },
          content: [{ type: 'text', text: 'same body' }],
        },
      ],
    };

    expect(isOnlyAutomaticIdFill(oldDoc, newDoc)).toBe(true);
  });

  it('treats the trailing empty paragraph appended by the editor as automatic', () => {
    const oldDoc = {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { id: null, level: 2 },
          content: [{ type: 'text', text: 'head' }],
        },
      ],
    };
    const newDoc = {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { id: 'abcdefghijkl', level: 2 },
          content: [{ type: 'text', text: 'head' }],
        },
        { type: 'paragraph', attrs: { id: 'mnopqrstuvwx' } },
      ],
    };

    expect(isOnlyAutomaticIdFill(oldDoc, newDoc)).toBe(true);
    expect(
      isOnlyAutomaticIdFill(null, {
        type: 'doc',
        content: [newDoc.content[1]],
      }),
    ).toBe(true);
  });

  it('does not treat an appended empty paragraph after a paragraph as automatic', () => {
    const para = (id: string | null) => ({
      type: 'paragraph',
      attrs: { id },
      content: [{ type: 'text', text: 'body' }],
    });
    expect(
      isOnlyAutomaticIdFill(
        { type: 'doc', content: [para('a')] },
        {
          type: 'doc',
          content: [para('a'), { type: 'paragraph', attrs: { id: 'b' } }],
        },
      ),
    ).toBe(false);
  });

  it('does not treat text changes as automatic ID fills', () => {
    const oldDoc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { id: null, indent: 0, textAlign: null },
          content: [{ type: 'text', text: 'same body' }],
        },
      ],
    };
    const newDoc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'abcdefghijkl', indent: 0 },
          content: [{ type: 'text', text: 'new body' }],
        },
      ],
    };

    expect(isOnlyAutomaticIdFill(oldDoc, newDoc)).toBe(false);
  });
});

describe('isSameDocIgnoringIds', () => {
  const doc = (id: string | undefined, text: string) => ({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        ...(id ? { attrs: { id } } : {}),
        content: [{ type: 'text', text }],
      },
    ],
  });

  it('ignores block id differences', () => {
    expect(isSameDocIgnoringIds(doc('aaa', 'x'), doc('bbb', 'x'))).toBe(true);
    expect(isSameDocIgnoringIds(doc(undefined, 'x'), doc('bbb', 'x'))).toBe(
      true,
    );
  });

  it('detects text changes', () => {
    expect(isSameDocIgnoringIds(doc('aaa', 'x'), doc('aaa', 'y'))).toBe(false);
  });
});
