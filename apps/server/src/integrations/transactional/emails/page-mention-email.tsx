import { Preview, Section, Text } from 'react-email';
import * as React from 'react';
import { content, paragraph } from '../css/styles';
import { EmailButton, MailBody } from '../partials/partials';

export interface ExcerptPart {
  text: string;
  recipient?: boolean;
  marks?: string[];
}

interface Props {
  actorName: string;
  pageTitle: string;
  pageUrl: string;
  excerpt?: ExcerptPart[];
}

function ExcerptText({ text, recipient, marks = [] }: ExcerptPart) {
  if (recipient) {
    return (
      <strong style={{ color: '#1554b0', backgroundColor: '#dceaff' }}>
        {text}
      </strong>
    );
  }
  if (text === '\n') return <br />;
  const decoration = [
    marks.includes('underline') && 'underline',
    marks.includes('strike') && 'line-through',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <span
      style={{
        fontWeight: marks.includes('bold') ? 700 : undefined,
        fontStyle: marks.includes('italic') ? 'italic' : undefined,
        textDecoration: decoration || undefined,
        backgroundColor: marks.includes('highlight') ? '#fff1ae' : undefined,
        ...(marks.includes('code') && {
          fontFamily: 'Consolas, monospace',
          backgroundColor: '#e5e9ef',
          padding: '1px 3px',
        }),
      }}
    >
      {text}
    </span>
  );
}

// React Email slices the preview at 150 UTF-16 units. Keep the mention in
// view and avoid splitting a surrogate pair in the middle of an emoji.
function inboxPreview(parts: ExcerptPart[]) {
  const anchor = parts.findIndex((part) => part.recipient);
  const text = (runs: ExcerptPart[]) => runs.map((run) => run.text).join('');
  const before = Array.from(text(parts.slice(0, anchor)));
  const prefix =
    before.length > 30 ? '…' + before.slice(-30).join('') : before.join('');
  const preview = (prefix + text(parts.slice(anchor)))
    .replace(/\s+/g, ' ')
    .trim();
  return preview.length > 150
    ? preview.slice(0, 149).replace(/[\ud800-\udbff]$/, '') + '…'
    : preview;
}

export const PageMentionEmail = ({
  actorName,
  pageTitle,
  pageUrl,
  excerpt,
}: Props) => {
  const preview = excerpt?.length ? inboxPreview(excerpt) : '';
  return (
    <MailBody>
      {preview && <Preview>{preview}</Preview>}
      <Section style={{ ...content, paddingTop: '20px', tableLayout: 'fixed' }}>
        <Text
          style={{
            ...paragraph,
            margin: '0 0 6px',
            color: '#475569',
            lineHeight: '22px',
            overflowWrap: 'anywhere',
          }}
        >
          <strong>{actorName}</strong> mentioned you in
        </Text>
        <Text
          style={{
            ...paragraph,
            margin: '0 0 12px',
            fontSize: '20px',
            fontWeight: 700,
            lineHeight: '28px',
            overflowWrap: 'anywhere',
          }}
        >
          {pageTitle}
        </Text>
        {preview && (
          <Text
            dir="auto"
            style={{
              ...paragraph,
              margin: '0 0 10px',
              padding: '12px 16px',
              backgroundColor: '#f4f7fb',
              borderLeft: '3px solid #176ae5',
              fontSize: '15px',
              lineHeight: '25px',
              color: '#1e293b',
              overflowWrap: 'anywhere',
              wordBreak: 'break-word',
            }}
          >
            {excerpt.map((part, index) => (
              <ExcerptText key={index} {...part} />
            ))}
          </Text>
        )}
      </Section>
      <EmailButton href={pageUrl}>View page</EmailButton>
    </MailBody>
  );
};

export default PageMentionEmail;
