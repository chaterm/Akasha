import * as Y from 'yjs';
import { markInlineComments } from './inline-comment-marks';

function buildDoc(blocks: Array<{ name: string; texts?: Array<[string, object?]> }>) {
  const ydoc = new Y.Doc();
  const fragment = ydoc.getXmlFragment('default');
  fragment.insert(
    0,
    blocks.map(({ name, texts }) => {
      const element = new Y.XmlElement(name);
      if (texts) {
        const text = new Y.XmlText();
        let offset = 0;
        for (const [value, attrs] of texts) {
          text.insert(offset, value, (attrs ?? {}) as never);
          offset += value.length;
        }
        element.insert(0, [text]);
      }
      return element;
    }),
  );
  return { ydoc, fragment };
}

function markedTexts(fragment: Y.XmlFragment) {
  const result = new Map<string, string>();
  const visit = (node: unknown) => {
    if (node instanceof Y.XmlText) {
      for (const op of node.toDelta()) {
        const id = op.attributes?.comment?.commentId;
        if (id) result.set(id, (result.get(id) ?? '') + op.insert);
      }
    } else if (node instanceof Y.XmlElement) {
      for (let i = 0; i < node.length; i++) visit(node.get(i));
    }
  };
  for (let i = 0; i < fragment.length; i++) visit(fragment.get(i));
  return result;
}

it('uses ZIP context to pick the right occurrence inside longer text', () => {
  const { fragment } = buildDoc([
    { name: 'image' },
    { name: 'paragraph', texts: [['2026-01 曲边 进展；2026-02 曲边 完成']] },
  ]);
  const result = markInlineComments(
    fragment,
    [
      {
        commentId: 'c1',
        text: '曲边',
        prefix: '进展；2026-02',
        suffix: '完成',
        resolved: false,
      },
    ],
    true,
  );
  expect(result).toEqual({ highlighted: 1, unmatched: [] });
  const paragraph = fragment.get(1) as Y.XmlElement;
  const delta = (paragraph.get(0) as Y.XmlText).toDelta();
  expect(delta[0].insert).toBe('2026-01 曲边 进展；2026-02 ');
  expect(delta[1]).toEqual({
    insert: '曲边',
    attributes: { comment: { commentId: 'c1', resolved: false } },
  });
});

it('matches selections spanning formatting and whitespace differences', () => {
  const { fragment } = buildDoc([
    {
      name: 'paragraph',
      texts: [['前文 '], ['切边', { bold: true }], [' 矫正 后文']],
    },
  ]);
  const result = markInlineComments(
    fragment,
    [{ commentId: 'c1', text: '切边矫正', prefix: '前文', suffix: '后文', resolved: true }],
    true,
  );
  expect(result.highlighted).toBe(1);
  expect(markedTexts(fragment).get('c1')).toBe('切边 矫正');
});

it('replaces stale marks of the same comments and keeps other comments', () => {
  const stale = { comment: { commentId: 'c1', resolved: false } };
  const other = { comment: { commentId: 'other', resolved: false } };
  const { fragment } = buildDoc([
    { name: 'paragraph', texts: [['错位', stale], ['甲', other], ['乙 甲 丙']] },
  ]);
  const result = markInlineComments(
    fragment,
    [{ commentId: 'c1', text: '甲', prefix: '', suffix: '', resolved: false }],
    true,
  );
  expect(result.highlighted).toBe(1);
  const marks = markedTexts(fragment);
  expect(marks.get('other')).toBe('甲');
  expect(marks.get('c1')).toBe('甲');
  const delta = ((fragment.get(0) as Y.XmlElement).get(0) as Y.XmlText).toDelta();
  expect(delta.map((op) => op.insert)).toEqual(['错位', '甲', '乙 ', '甲', ' 丙']);
  expect(delta[0].attributes).toBeUndefined();
});

it('skips code blocks and reports unmatched comments without writing in dry-run', () => {
  const { fragment } = buildDoc([
    { name: 'codeBlock', texts: [['secret']] },
    { name: 'paragraph', texts: [['正文']] },
  ]);
  const result = markInlineComments(
    fragment,
    [
      { commentId: 'c1', text: 'secret', resolved: false },
      { commentId: 'c2', text: '正文', resolved: false },
    ],
    false,
  );
  expect(result).toEqual({ highlighted: 1, unmatched: ['c1'] });
  expect(markedTexts(fragment).size).toBe(0);
});
