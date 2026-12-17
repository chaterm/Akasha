import { jsonToHtml } from './collaboration.util';

const docWithTextColor = (color: string) => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text: 'hello',
          marks: [{ type: 'textStyle', attrs: { color } }],
        },
      ],
    },
  ],
});

const docWithHighlight = (color: string) => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text: 'hello',
          marks: [{ type: 'highlight', attrs: { color } }],
        },
      ],
    },
  ],
});

describe('color sanitization in exported HTML', () => {
  it('keeps a valid custom text color', () => {
    expect(jsonToHtml(docWithTextColor('#0F766E'))).toContain(
      'color: #0f766e',
    );
  });

  it('drops a text color that appends extra declarations', () => {
    const html = jsonToHtml(
      docWithTextColor('red; position: fixed; inset: 0; z-index: 9999'),
    );

    expect(html).not.toContain('position');
    expect(html).not.toContain('z-index');
    expect(html).toContain('hello');
  });

  it('drops a text color that tries to load a remote url', () => {
    const html = jsonToHtml(
      docWithTextColor('red;background-image:url(https://evil.test/x.png)'),
    );

    expect(html).not.toContain('evil.test');
  });

  it('drops a highlight color that appends extra declarations', () => {
    const html = jsonToHtml(
      docWithHighlight('yellow; position: fixed; inset: 0'),
    );

    expect(html).not.toContain('position');
    expect(html).not.toContain('inset');
  });

  it('keeps a valid custom highlight color and exposes it as a variable', () => {
    const html = jsonToHtml(docWithHighlight('#8EE6C8'));

    expect(html).toContain('data-color="#8ee6c8"');
    expect(html).toContain('--highlight-color: #8ee6c8');
  });
});
