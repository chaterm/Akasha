import { Link, Section, Text } from 'react-email';
import * as React from 'react';
import { content, link, paragraph } from '../css/styles';
import {
  CommentQuoteCard,
  EmailButton,
  EmailMetaLine,
  getGreetingName,
  MailBody,
  type ExcerptPart,
} from '../partials/partials';
import { relativeTime } from '../utils/utils';

interface Props {
  actorName: string;
  pageTitle: string;
  commentUrl: string;
  userName?: string;
  spaceName?: string;
  createdAt?: Date | string | null;
  selection?: string | null;
  excerpt?: ExcerptPart[];
}

export const CommentMentionEmail = ({
  actorName,
  pageTitle,
  commentUrl,
  userName,
  spaceName,
  createdAt,
  selection,
  excerpt = [],
}: Props) => {
  const relative = relativeTime(createdAt);
  return (
    <MailBody>
      <Section style={{ ...content, lineHeight: '22px' }}>
        <Text style={paragraph}>Hi {getGreetingName(userName)},</Text>
        <Text style={paragraph}>
          <strong>{actorName}</strong> mentioned you in a comment on{' '}
          <Link href={commentUrl} style={link}>
            <strong>{pageTitle}</strong>
          </Link>
          {spaceName ? ` in the ${spaceName} space` : ''}.
        </Text>
        {relative && <EmailMetaLine>{relative}</EmailMetaLine>}
        <CommentQuoteCard selection={selection} excerpt={excerpt} />
      </Section>
      <EmailButton href={commentUrl}>View comment</EmailButton>
    </MailBody>
  );
};

export default CommentMentionEmail;
