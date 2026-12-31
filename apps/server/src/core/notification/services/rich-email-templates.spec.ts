import { toPlainText } from 'react-email';
import { renderToStaticMarkup } from 'react-dom/server';
import { PageUpdateEmail } from '@akasha/transactional/emails/page-update-email';
import { CommentMentionEmail } from '@akasha/transactional/emails/comment-mention-email';
import { CommentCreateEmail } from '@akasha/transactional/emails/comment-created-email';
import { PageMentionEmail } from '@akasha/transactional/emails/page-mention-email';
import { PageUpdateDigestEmail } from '@akasha/transactional/emails/page-update-digest-email';
import { CommentResolvedEmail } from '@akasha/transactional/emails/comment-resolved-email';
import { commentTextExcerpt } from './comment-excerpts';
import { pageMentionSectionTitles } from './page-mention-excerpts';

const render = (template: React.ReactElement) => {
  const html = renderToStaticMarkup(template);
  return { html, text: toPlainText(html) };
};

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

describe('transactional email content', () => {
  it('shows change summary in page update email', () => {
    const { html, text } = render(
      PageUpdateEmail({
        userName: 'Jamie Chen',
        actorName: 'Alex Chen',
        pageTitle: 'Q3 Product Roadmap',
        pageUrl: 'https://example.test/s/product/p/roadmap',
        spaceName: 'Product',
        version: 18,
        added: 42,
        deleted: 11,
        changeCount: 3,
        updatedAt: minutesAgo(2),
      }),
    );
    expect(text).toContain('Hi Jamie,');
    expect(text).toContain('What changed');
    expect(text).toContain('+42');
    expect(text).toContain('−11');
    expect(text).not.toContain('Version 18');
    expect(text).toContain('3 changed ranges');
    expect(text).toContain('2 minutes ago');
    expect(html).toContain('https://example.test/s/product/p/roadmap');
  });

  it('falls back cleanly when no history diff is available', () => {
    const { text } = render(
      PageUpdateEmail({
        userName: 'Jamie',
        actorName: 'Alex',
        pageTitle: 'Roadmap',
        pageUrl: 'https://example.test/p',
        spaceName: 'Product',
      }),
    );
    expect(text).toContain('Alex updated Roadmap');
    expect(text).not.toContain('What changed');
  });

  it('shows selection and comment body with mention highlight', () => {
    const excerpt = commentTextExcerpt(
      {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'mention',
                attrs: {
                  id: 'm1',
                  entityType: 'user',
                  entityId: 'u1',
                  label: 'Jamie',
                },
              },
              { type: 'text', text: ' 请确认交付日期' },
            ],
          },
        ],
      },
      ['u1'],
    );
    const { html, text } = render(
      CommentMentionEmail({
        actorName: 'Alex',
        pageTitle: 'Roadmap',
        commentUrl: 'https://example.test/s/product/p/roadmap?commentId=c1',
        userName: 'Jamie Chen',
        spaceName: 'Product',
        createdAt: minutesAgo(5),
        selection: 'Beta launch · Oct 15',
        excerpt,
      }),
    );
    expect(text).toContain('Hi Jamie,');
    expect(text).toContain('Product space');
    expect(text).toContain('5 minutes ago');
    expect(text).toContain('Beta launch · Oct 15');
    expect(text).toContain('@Jamie 请确认交付日期');
    expect(html).toContain('background-color:#dceaff');
    expect(html).toContain('View comment');
  });

  it('distinguishes replies and shows the comment body', () => {
    const { html, text } = render(
      CommentCreateEmail({
        actorName: 'Alex',
        pageTitle: 'Roadmap',
        commentUrl: 'https://example.test/s/product/p/roadmap?commentId=c1',
        userName: 'Jamie Chen',
        spaceName: 'Product',
        createdAt: minutesAgo(12),
        isReply: true,
        selection: 'QA 需要同步排期',
        excerpt: commentTextExcerpt({
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: '已和 QA 确认，可以提前到 Week 3。' },
              ],
            },
          ],
        }),
      }),
    );
    expect(text).toContain('Hi Jamie,');
    expect(text).toContain('replied to a comment on Roadmap');
    expect(text).toContain('QA 需要同步排期');
    expect(text).toContain('已和 QA 确认，可以提前到 Week 3。');
    expect(text).toContain('12 minutes ago');
    expect(html).toContain('View comment');
    expect(html).not.toContain('View thread');
  });
});

describe('mention and digest email context', () => {
  it('adds space, section and time context to page mention email', () => {
    const { html, text } = render(
      PageMentionEmail({
        actorName: 'Alex',
        pageTitle: 'Roadmap',
        pageUrl: 'https://example.test/s/product/p/roadmap',
        excerpt: [
          { text: 'Milestones / ' },
          { text: '@Jamie', recipient: true },
          { text: ' 请确认交付日期' },
        ],
        spaceName: 'Product',
        sectionTitle: 'Milestones',
        createdAt: minutesAgo(8),
      }),
    );
    expect(text).toContain('Product space · in “Milestones” · 8 minutes ago');
    expect(text).toContain('@Jamie 请确认交付日期');
    expect(html).toContain('background-color:#dceaff');
  });

  it('groups digest updates by space and shows change counts', () => {
    const { text } = render(
      PageUpdateDigestEmail({
        userName: 'Jamie Chen',
        totalUpdates: 2,
        totalAdded: 68,
        totalDeleted: 15,
        pageUpdates: [
          {
            title: 'Roadmap',
            url: 'https://example.test/s/product/p/roadmap',
            updatedBy: ['Alex Chen'],
            spaceName: 'Product',
            added: 42,
            deleted: 11,
            changeCount: 3,
            updatedAt: minutesAgo(2),
          },
          {
            title: 'Design Notes',
            url: 'https://example.test/s/design/p/notes',
            updatedBy: ['Mia Liu'],
            spaceName: 'Design',
            added: 26,
            deleted: 4,
            updatedAt: minutesAgo(35),
          },
        ],
      }),
    );
    expect(text).toContain('2 updates across 2 spaces');
    expect(text).toContain('+68');
    expect(text).toContain('−15');
    expect(text).toContain('Product');
    expect(text).toContain('Design');
    expect(text).toContain('+42');
    expect(text).toContain('−11');
    expect(text).toContain('Edited by Alex Chen');
    expect(text).toContain('2 minutes ago');
  });

  it('shows the original comment in resolved email', () => {
    const { html, text } = render(
      CommentResolvedEmail({
        actorName: 'Alex',
        pageTitle: 'Roadmap',
        commentUrl: 'https://example.test/s/product/p/roadmap?commentId=c1',
        userName: 'Jamie Chen',
        spaceName: 'Product',
        resolvedAt: minutesAgo(60),
        selection: 'Beta launch · Oct 15',
        excerpt: commentTextExcerpt({
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: '这个时间线要不要和发布计划对齐？' },
              ],
            },
          ],
        }),
      }),
    );
    expect(text).toContain('Hi Jamie,');
    expect(text).toContain('resolved your comment on Roadmap');
    expect(text).toContain('Beta launch · Oct 15');
    expect(html).toContain('View comment');
    expect(html).not.toContain('View thread');
    expect(text).toContain('这个时间线要不要和发布计划对齐？');
  });
});

describe('excerpt helpers', () => {
  it('extracts comment text with marks and caps length', () => {
    const excerpt = commentTextExcerpt(
      {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'A'.repeat(700),
                marks: [{ type: 'bold' }],
              },
            ],
          },
        ],
      },
      [],
    );
    expect(excerpt).toHaveLength(2);
    expect(excerpt[0].text).toHaveLength(600);
    expect(excerpt[0].marks).toEqual(['bold']);
    expect(excerpt[1].text).toBe('…');
  });

  it('records the nearest heading for page mentions', () => {
    const sections = pageMentionSectionTitles(
      {
        type: 'doc',
        content: [
          {
            type: 'heading',
            content: [{ type: 'text', text: 'Milestones' }],
          },
          {
            type: 'paragraph',
            content: [
              {
                type: 'mention',
                attrs: {
                  id: 'm1',
                  entityType: 'user',
                  entityId: 'u1',
                  label: 'Jamie',
                },
              },
            ],
          },
        ],
      },
      [{ mentionId: 'm1', userId: 'u1' }],
    );
    expect(sections.get('m1')).toBe('Milestones');
  });

  it('drops section titles for duplicate mention ids', () => {
    const mentionNode = {
      type: 'mention',
      attrs: { id: 'm1', entityType: 'user', entityId: 'u1', label: 'Jamie' },
    };
    const sections = pageMentionSectionTitles(
      {
        type: 'doc',
        content: [
          { type: 'heading', content: [{ type: 'text', text: 'Milestones' }] },
          { type: 'paragraph', content: [mentionNode] },
          { type: 'paragraph', content: [mentionNode] },
        ],
      },
      [{ mentionId: 'm1', userId: 'u1' }],
    );
    expect(sections.has('m1')).toBe(false);
  });

  it('keeps list markers and code block text in comment excerpts', () => {
    const excerpt = commentTextExcerpt({
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: '第一项' }],
                },
              ],
            },
          ],
        },
        {
          type: 'orderedList',
          attrs: { start: 2 },
          content: [
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: '第二项' }],
                },
              ],
            },
          ],
        },
        {
          type: 'codeBlock',
          content: [{ type: 'text', text: 'const answer = 42;' }],
        },
      ],
    });
    expect(excerpt.map((part) => part.text).join('')).toContain('• 第一项');
    expect(excerpt.map((part) => part.text).join('')).toContain('2. 第二项');
    expect(excerpt.map((part) => part.text).join('')).toContain(
      'const answer = 42;',
    );
  });
});

describe('empty diff handling', () => {
  it('does not render a change card while the diff is pending', () => {
    const { text } = render(
      PageUpdateEmail({
        userName: 'Jamie',
        actorName: 'Alex',
        pageTitle: 'Roadmap',
        pageUrl: 'https://example.test/p',
        spaceName: 'Product',
        added: null,
        deleted: null,
        changeCount: null,
        updatedAt: minutesAgo(1),
      }),
    );
    expect(text).not.toContain('What changed');
  });

  it('does not show zero totals in digest without diff data', () => {
    const { text } = render(
      PageUpdateDigestEmail({
        userName: 'Jamie',
        totalUpdates: 1,
        pageUpdates: [
          {
            title: 'Roadmap',
            url: 'https://example.test/p',
            updatedBy: ['Alex'],
            spaceName: 'Product',
          },
        ],
      }),
    );
    expect(text).not.toContain('+0');
    expect(text).not.toContain('−0');
  });
});

describe('mention section and selection edge cases', () => {
  it('restores the outer heading after leaving a container', () => {
    const mention = (id: string) => ({
      type: 'mention',
      attrs: { id, entityType: 'user', entityId: 'u1', label: 'Jamie' },
    });
    const sections = pageMentionSectionTitles(
      {
        type: 'doc',
        content: [
          { type: 'heading', content: [{ type: 'text', text: 'Outer' }] },
          {
            type: 'blockquote',
            content: [
              { type: 'heading', content: [{ type: 'text', text: 'Inner' }] },
              { type: 'paragraph', content: [mention('m1')] },
            ],
          },
          { type: 'paragraph', content: [mention('m2')] },
        ],
      },
      [
        { mentionId: 'm1', userId: 'u1' },
        { mentionId: 'm2', userId: 'u1' },
      ],
    );
    expect(sections.get('m1')).toBe('Inner');
    expect(sections.get('m2')).toBe('Outer');
  });

  it('truncates long selections in comment quote cards', () => {
    const selection = '😀'.repeat(210);
    const { text } = render(
      CommentResolvedEmail({
        actorName: 'Alex',
        pageTitle: 'Roadmap',
        commentUrl: 'https://example.test/p?commentId=c1',
        userName: 'Jamie',
        spaceName: 'Product',
        selection,
        excerpt: commentTextExcerpt({
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: '评论正文' }],
            },
          ],
        }),
      }),
    );
    expect(text).toContain('😀'.repeat(200) + '…');
    expect(text).not.toContain('😀'.repeat(201));
  });
});
