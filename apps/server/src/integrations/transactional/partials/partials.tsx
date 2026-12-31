import {
  button as buttonStyle,
  container,
  footer,
  logo,
  main,
  paragraph,
} from '../css/styles';
import { relativeTime } from '../utils/utils';
import { Body, Container, Head, Html, Row, Section, Text } from 'react-email';
import * as React from 'react';

export type ExcerptMark =
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strike'
  | 'code'
  | 'highlight';

export interface ExcerptPart {
  text: string;
  recipient?: boolean;
  marks?: ExcerptMark[];
}

export interface ChangeSummary {
  version?: number | null;
  added?: number | null;
  deleted?: number | null;
  changeCount?: number | null;
  updatedAt?: Date | string | null;
}

export function joinMeta(parts: (string | null | undefined | false)[]): string {
  return parts.filter(Boolean).join(' · ');
}

export function ExcerptText({ text, recipient, marks = [] }: ExcerptPart) {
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

interface MailBodyProps {
  children: React.ReactNode;
}

export function MailBody({ children }: MailBodyProps) {
  return (
    <Html>
      <Head />
      <Body style={main}>
        <MailHeader />
        <Container style={container}>{children}</Container>
        <MailFooter />
      </Body>
    </Html>
  );
}

export function MailHeader() {
  return (
    <Section style={logo}>{/* <Heading style={h1}>akasha</Heading> */}</Section>
  );
}

interface EmailButtonProps {
  href: string;
  children: React.ReactNode;
}

export function EmailButton({ href, children }: EmailButtonProps) {
  return (
    <table
      role="presentation"
      cellPadding="0"
      cellSpacing="0"
      style={{ margin: '0 0 15px 15px' }}
    >
      <tr>
        <td
          style={{
            backgroundColor: buttonStyle.backgroundColor,
            borderRadius: buttonStyle.borderRadius,
            textAlign: 'center' as const,
          }}
        >
          <a
            href={href}
            target="_blank"
            style={{
              color: buttonStyle.color,
              fontFamily: buttonStyle.fontFamily,
              fontSize: buttonStyle.fontSize,
              textDecoration: 'none',
              display: 'inline-block',
              padding: '8px 16px',
            }}
          >
            {children}
          </a>
        </td>
      </tr>
    </table>
  );
}

export function EmailMetaLine({ children }: { children: React.ReactNode }) {
  return (
    <Text
      style={{
        ...paragraph,
        margin: '0 0 12px',
        fontSize: 12,
        lineHeight: '18px',
        color: '#64748b',
      }}
    >
      {children}
    </Text>
  );
}

const MAX_SELECTION_CHARS = 200;

function truncateSelection(value: string): string {
  const chars = Array.from(value);
  return chars.length > MAX_SELECTION_CHARS
    ? chars.slice(0, MAX_SELECTION_CHARS).join('') + '…'
    : value;
}

export function CommentQuoteCard({
  selection,
  excerpt,
}: {
  selection?: string | null;
  excerpt: ExcerptPart[];
}) {
  if (!selection && !excerpt.length) return null;
  const quoted = selection ? truncateSelection(selection) : null;
  return (
    <Section
      style={{
        margin: '0 0 12px',
        padding: '10px 14px',
        backgroundColor: '#f4f7fb',
        borderLeft: '3px solid #176ae5',
      }}
    >
      {quoted && (
        <Text
          style={{
            ...paragraph,
            margin: '0 0 7px',
            paddingBottom: '6px',
            borderBottom: '1px dashed #cbd5e1',
            fontSize: 12,
            lineHeight: '18px',
            color: '#64748b',
          }}
        >
          “{quoted}”
        </Text>
      )}
      {excerpt.length > 0 && (
        <Text
          dir="auto"
          style={{
            ...paragraph,
            margin: '0',
            fontSize: 14,
            lineHeight: '23px',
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
  );
}

export function DiffCounts({
  added,
  deleted,
}: Pick<ChangeSummary, 'added' | 'deleted'>) {
  return (
    <>
      {added != null && (
        <span style={{ color: '#15803d', marginRight: 6 }}>+{added}</span>
      )}
      {deleted != null && <span style={{ color: '#b91c1c' }}>−{deleted}</span>}
    </>
  );
}

export function ChangeSummaryCard({
  added,
  deleted,
  changeCount,
  updatedAt,
}: ChangeSummary) {
  const relative = relativeTime(updatedAt);
  const hasDiff = added != null || deleted != null || changeCount != null;
  if (!hasDiff) return null;
  return (
    <Section
      style={{
        border: '1px solid #e8e5ef',
        padding: '10px 12px',
        margin: '0 0 12px',
        backgroundColor: '#fcfdff',
      }}
    >
      <Text
        style={{
          ...paragraph,
          margin: '0 0 4px',
          fontSize: 13,
          fontWeight: 'bold' as const,
          color: '#0f172a',
        }}
      >
        What changed
        {(added != null || deleted != null) && (
          <span style={{ marginLeft: 8 }}>
            <DiffCounts added={added} deleted={deleted} />
          </span>
        )}
      </Text>
      <Text
        style={{
          ...paragraph,
          margin: '0',
          fontSize: 12,
          lineHeight: '18px',
          color: '#64748b',
        }}
      >
        {joinMeta([
          changeCount != null
            ? `${changeCount} changed range${changeCount === 1 ? '' : 's'}`
            : null,
          relative,
        ])}
      </Text>
    </Section>
  );
}

export function MailFooter() {
  return (
    <Section style={footer}>
      <Row>
        <Text style={{ textAlign: 'center', color: '#706a7b' }}>
          © {new Date().getFullYear()} Akasha, All Rights Reserved <br />
        </Text>
      </Row>
    </Section>
  );
}

export function getGreetingName(name?: string): string {
  return name?.split(' ')[0] || 'there';
}
