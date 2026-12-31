import { Link, Section, Text } from 'react-email';
import * as React from 'react';
import { content, link, paragraph } from '../css/styles';
import {
  ChangeSummaryCard,
  EmailButton,
  getGreetingName,
  MailBody,
  type ChangeSummary,
} from '../partials/partials';

interface Props extends ChangeSummary {
  userName: string;
  actorName: string;
  pageTitle: string;
  pageUrl: string;
  spaceName: string;
}

export const PageUpdateEmail = ({
  userName,
  actorName,
  pageTitle,
  pageUrl,
  spaceName,
  added,
  deleted,
  changeCount,
  updatedAt,
}: Props) => {
  return (
    <MailBody>
      <Section style={content}>
        <Text style={paragraph}>Hi {getGreetingName(userName)},</Text>
        <Text style={paragraph}>
          <strong>{actorName}</strong> updated{' '}
          <Link href={pageUrl} style={link}>
            <strong>{pageTitle}</strong>
          </Link>{' '}
          in the <strong>{spaceName}</strong> space.
        </Text>
        <ChangeSummaryCard
          added={added}
          deleted={deleted}
          changeCount={changeCount}
          updatedAt={updatedAt}
        />
      </Section>
      <EmailButton href={pageUrl}>View page</EmailButton>
    </MailBody>
  );
};

export default PageUpdateEmail;
