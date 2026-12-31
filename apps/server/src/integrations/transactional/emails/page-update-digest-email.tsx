import { Link, Section, Text } from 'react-email';
import * as React from 'react';
import { content, link, paragraph } from '../css/styles';
import {
  DiffCounts,
  getGreetingName,
  joinMeta,
  MailBody,
  type ChangeSummary,
} from '../partials/partials';
import { relativeTime } from '../utils/utils';

export interface DigestPageUpdate extends ChangeSummary {
  title: string;
  url: string;
  updatedBy: string[];
  spaceName?: string;
}

interface Props {
  userName: string;
  pageUpdates: DigestPageUpdate[];
  totalUpdates: number;
  totalAdded?: number;
  totalDeleted?: number;
}

function DigestPageCard({ page }: { page: DigestPageUpdate }) {
  const hasDiff = page.added != null || page.deleted != null;
  const meta = joinMeta([
    page.updatedBy.length > 0 ? `Edited by ${page.updatedBy.join(', ')}` : null,
    page.changeCount != null ? `${page.changeCount} changed` : null,
    relativeTime(page.updatedAt),
  ]);
  return (
    <Section style={pageCard}>
      <Text style={pageTitle}>
        <Link href={page.url} style={link}>
          {page.title}
        </Link>
        {hasDiff && (
          <span style={{ marginLeft: 8, fontWeight: 400, fontSize: 12 }}>
            <DiffCounts added={page.added} deleted={page.deleted} />
          </span>
        )}
      </Text>
      <Text style={updatedByText}>{meta}</Text>
    </Section>
  );
}

export const PageUpdateDigestEmail = ({
  userName,
  pageUpdates,
  totalUpdates,
  totalAdded,
  totalDeleted,
}: Props) => {
  const groups = new Map<string, DigestPageUpdate[]>();
  for (const page of pageUpdates) {
    const space = page.spaceName ?? 'Pages';
    const list = groups.get(space) ?? [];
    list.push(page);
    groups.set(space, list);
  }
  const spaces = [...groups.entries()];
  const hasTotals = totalAdded != null || totalDeleted != null;

  return (
    <MailBody>
      <Section style={content}>
        <Text style={paragraph}>Hi {getGreetingName(userName)},</Text>
        <Text style={paragraph}>
          There {totalUpdates === 1 ? 'has' : 'have'} been{' '}
          <strong>
            {totalUpdates} update{totalUpdates === 1 ? '' : 's'}
          </strong>
          {spaces.length > 1 ? ` across ${spaces.length} spaces` : ''} since
          your last update.
          {hasTotals && (
            <span style={{ color: '#64748b', marginLeft: 8 }}>
              <DiffCounts added={totalAdded} deleted={totalDeleted} />
            </span>
          )}
        </Text>

        {spaces.map(([spaceName, updates]) => (
          <Section key={spaceName}>
            {spaces.length > 1 && <Text style={groupHeading}>{spaceName}</Text>}
            {updates.map((page, i) => (
              <DigestPageCard key={i} page={page} />
            ))}
          </Section>
        ))}
      </Section>
    </MailBody>
  );
};

const groupHeading = {
  ...paragraph,
  margin: '12px 0 6px',
  fontSize: 12,
  fontWeight: 'bold' as const,
  color: '#64748b',
};

const pageCard = {
  borderLeft: '3px solid #e8e5ef',
  paddingLeft: '12px',
  marginBottom: '12px',
};

const pageTitle = {
  ...paragraph,
  margin: '0 0 2px 0',
  fontSize: 14,
  fontWeight: 'bold' as const,
};

const updatedByText = {
  ...paragraph,
  margin: '0',
  fontSize: 13,
  color: '#666',
};

export default PageUpdateDigestEmail;
