import { Window } from 'happy-dom';
import { getSchema } from '@tiptap/core';
import { DOMParser as PMDOMParser } from '@tiptap/pm/model';
import { tiptapExtensions } from '../../../../collaboration/collaboration.util';
import { generateJSON } from './generateJSON';
import { closestFast, matchesSelectorFast } from './fast-selector-matches';

const HTML = `
  <ul data-type="taskList"><li data-type="taskItem" data-checked="true">x</li></ul>
  <a href="/x">a</a><a>no href</a>
  <span data-type="mention" data-id="1">m</span><span data-type="Mention">M</span>
  <span data-comment-id="c">c</span><span>plain</span>
  <div data-type="callout"><p>c</p></div><div data-type="callout-x"></div><div></div>
  <div data-youtube-video><iframe src="https://youtube.com"></iframe></div><iframe></iframe>
  <img src="data:image/png;base64,AA"><img src="/a.png"><img>
  <svg><a href="#s">svg link</a></svg>
  <table><tbody><tr><th>h</th><td>d</td></tr></tbody></table>
  <h2>t</h2><pre>code</pre><br><hr>
`;

describe('matchesSelectorFast', () => {
  it('agrees with native matches for every parse rule selector', () => {
    const window = new Window();
    try {
      const doc = new window.DOMParser().parseFromString(
        `<!DOCTYPE html><html><body>${HTML}</body></html>`,
        'text/html',
      );
      const parser = PMDOMParser.fromSchema(getSchema(tiptapExtensions)) as any;
      const selectors: string[] = [
        ...parser.tags.map((rule: any) => rule.tag),
        'div > p',
        'tbody',
        'ul, ol',
        'svg a',
        '[data-type="callout"]',
        'input[type="CHECKBOX"]',
      ];
      const elements = Array.from(doc.body.querySelectorAll('*')) as any[];

      for (const element of elements) {
        for (const selector of selectors) {
          expect([
            selector,
            matchesSelectorFast(element, selector, element.matches),
          ]).toEqual([selector, element.matches(selector)]);
          expect([
            selector,
            closestFast(element, selector, element.closest),
          ]).toEqual([selector, element.closest(selector)]);
        }
      }
    } finally {
      window.happyDOM.close();
    }
  });

  it('keeps generateJSON output for a mixed document', () => {
    const json = generateJSON(HTML, tiptapExtensions);
    const types = new Set<string>();
    const walk = (node: any) => {
      types.add(node.type);
      node.content?.forEach(walk);
    };
    walk(json);

    expect([...types]).toEqual(
      expect.arrayContaining([
        'taskList',
        'taskItem',
        'mention',
        'callout',
        'youtube',
        'image',
        'table',
        'heading',
        'codeBlock',
        'horizontalRule',
      ]),
    );
  });
});
