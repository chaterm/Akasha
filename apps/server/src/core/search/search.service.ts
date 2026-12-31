import { Injectable } from '@nestjs/common';
import { SearchDTO, SearchSuggestionDTO } from './dto/search.dto';
import { SearchResponseDto } from './dto/search-response.dto';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB } from '@akasha/db/types/kysely.types';
import { sql } from 'kysely';
import { PageRepo } from '@akasha/db/repos/page/page.repo';
import { SpaceMemberRepo } from '@akasha/db/repos/space/space-member.repo';
import { ShareRepo } from '@akasha/db/repos/share/share.repo';
import { PagePermissionRepo } from '@akasha/db/repos/page/page-permission.repo';
import { UserRole } from '../../common/helpers/types/permission';
import { LabelType } from '@akasha/db/repos/label/label.repo';

const MAX_PAGE_SEARCH_RESULTS = 500;

// eslint-disable-next-line @typescript-eslint/no-require-imports
const tsquery = require('pg-tsquery')();

function hasLabelFilters(searchParams: SearchDTO) {
  return Boolean(
    searchParams.labelIds?.length || searchParams.labelNames?.length,
  );
}

function modifiedToUpperBound(value: string) {
  const date = new Date(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return date;
}

@Injectable()
export class SearchService {
  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private pageRepo: PageRepo,
    private shareRepo: ShareRepo,
    private spaceMemberRepo: SpaceMemberRepo,
    private pagePermissionRepo: PagePermissionRepo,
  ) {}

  hasCollaboratorMembership(userId: string) {
    return this.spaceMemberRepo.hasCollaboratorMembership(userId);
  }

  async searchPage(
    searchParams: SearchDTO,
    opts: {
      userId?: string;
      workspaceId: string;
    },
  ): Promise<{ items: SearchResponseDto[]; total: number }> {
    const { query } = searchParams;

    if (query.length < 1) {
      return { items: [], total: 0 };
    }
    const searchQuery = tsquery(query.trim() + '*');
    const limit = searchParams.limit || 50;
    const offset = searchParams.offset || 0;

    let queryResults = this.db
      .selectFrom('pages')
      .select([
        'id',
        sql<number>`ts_rank(tsv, to_tsquery('english', f_unaccent(${searchQuery})))`.as(
          'rank',
        ),
      ])
      .where((eb) =>
        searchParams.titleOnly
          ? eb(
              sql`LOWER(f_unaccent(pages.title))`,
              'like',
              sql`LOWER(f_unaccent(${`%${query.trim()}%`}))`,
            )
          : eb.or([
              eb(
                'tsv',
                '@@',
                sql<string>`to_tsquery('english', f_unaccent(${searchQuery}))`,
              ),
              eb(
                sql`LOWER(f_unaccent(pages.title))`,
                'like',
                sql`LOWER(f_unaccent(${`%${query.trim()}%`}))`,
              ),
              eb(
                sql`LOWER(f_unaccent(pages.text_content))`,
                'like',
                sql`LOWER(f_unaccent(${`%${query.trim()}%`}))`,
              ),
            ]),
      )
      .$if(Boolean(searchParams.creatorId), (qb) =>
        qb.where('creatorId', '=', searchParams.creatorId),
      )
      .$if(Boolean(searchParams.modifiedFrom), (qb) =>
        qb.where('updatedAt', '>=', new Date(searchParams.modifiedFrom!)),
      )
      .$if(Boolean(searchParams.modifiedTo), (qb) =>
        qb.where(
          'updatedAt',
          '<',
          modifiedToUpperBound(searchParams.modifiedTo!),
        ),
      )
      .$if(hasLabelFilters(searchParams), (qb) =>
        qb.where(
          sql<boolean>`exists (
            select 1
            from page_labels pl
            inner join labels l on l.id = pl.label_id
            where pl.page_id = pages.id
              and l.workspace_id = ${opts.workspaceId}
              and l.type = ${LabelType.PAGE}
              and (
                ${searchParams.labelIds?.length ? sql`l.id in (${sql.join(searchParams.labelIds.map((id) => sql`${id}`))})` : sql`false`}
                or
                ${searchParams.labelNames?.length ? sql`l.name in (${sql.join(searchParams.labelNames.map((name) => sql`${name}`))})` : sql`false`}
              )
          )`,
        ),
      )
      .where('deletedAt', 'is', null)
      .orderBy('rank', 'desc')
      .orderBy('id', 'asc')
      .limit(MAX_PAGE_SEARCH_RESULTS);

    if (searchParams.spaceId) {
      queryResults = queryResults.where('spaceId', '=', searchParams.spaceId);
    } else if (opts.userId && !searchParams.spaceId) {
      queryResults = queryResults
        .where(
          'spaceId',
          'in',
          this.spaceMemberRepo.getUserSpaceIdsQuery(opts.userId),
        )
        .where('workspaceId', '=', opts.workspaceId);
    } else if (searchParams.shareId && !searchParams.spaceId && !opts.userId) {
      const shareId = searchParams.shareId;
      const share = await this.findActiveShare(shareId, opts.workspaceId);
      if (!share) {
        return { items: [], total: 0 };
      }

      const isRestricted = await this.pagePermissionRepo.hasRestrictedAncestor(
        share.pageId,
      );
      if (isRestricted) {
        return { items: [], total: 0 };
      }

      const pageIdsToSearch = [];
      if (share.includeSubPages) {
        const pageList =
          await this.pageRepo.getPageAndDescendantsExcludingRestricted(
            share.pageId,
            {
              includeContent: false,
            },
          );

        pageIdsToSearch.push(...pageList.map((page) => page.id));
      } else {
        pageIdsToSearch.push(share.pageId);
      }

      if (pageIdsToSearch.length > 0) {
        queryResults = queryResults
          .where('id', 'in', pageIdsToSearch)
          .where('workspaceId', '=', opts.workspaceId);
      } else {
        return { items: [], total: 0 };
      }
    } else {
      return { items: [], total: 0 };
    }

    if (opts.userId)
      queryResults = queryResults.where(
        this.pagePermissionRepo.scopedPageListFilter(opts.userId),
      );
    let candidates = await queryResults.execute();

    if (opts.userId && candidates.length > 0) {
      const accessibleIds =
        await this.pagePermissionRepo.filterAccessiblePageIds({
          pageIds: candidates.map((r) => r.id),
          userId: opts.userId,
          spaceId: searchParams.spaceId,
        });
      const accessibleSet = new Set(accessibleIds);
      candidates = candidates.filter((r) => accessibleSet.has(r.id));
    }

    const total = candidates.length;
    const pageIds = candidates.slice(offset, offset + limit).map((r) => r.id);
    if (pageIds.length === 0) {
      return { items: [], total };
    }

    let detailQuery = this.db
      .selectFrom('pages')
      .select([
        'id',
        'slugId',
        'title',
        'icon',
        'creatorId',
        'createdAt',
        'updatedAt',
        sql<number>`ts_rank(tsv, to_tsquery('english', f_unaccent(${searchQuery})))`.as(
          'rank',
        ),
        sql<string>`ts_headline('english', text_content, to_tsquery('english', f_unaccent(${searchQuery})),'MinWords=9, MaxWords=10, MaxFragments=3')`.as(
          'highlight',
        ),
      ])
      .where('id', 'in', pageIds);

    detailQuery = detailQuery.select(
      opts.userId
        ? this.pagePermissionRepo.scopedParentPageId(opts.userId)
        : 'parentPageId',
    );
    if (!searchParams.shareId) {
      detailQuery = detailQuery.select((eb) => this.pageRepo.withSpace(eb));
    }

    const details: any[] = await detailQuery.execute();
    const detailById = new Map(details.map((d) => [d.id, d]));

    const searchResults = pageIds
      .map((id) => detailById.get(id))
      .filter(Boolean)
      .map((result: SearchResponseDto) => {
        result.wholeWord = true;
        if (!result.highlight) {
          result.matchedText = [];
          return result;
        }

        result.highlight = result.highlight
          .replace(/\r\n|\r|\n/g, ' ')
          .replace(/\s+/g, ' ');

        result.matchedText = [
          ...new Set(
            Array.from(
              result.highlight.matchAll(/<b>([^<]*)<\/b>/gi),
              (match) => match[1],
            ),
          ),
        ];

        return result;
      });

    return { items: searchResults, total };
  }

  async findActiveShare(shareId: string, workspaceId: string) {
    return this.shareRepo.findById(shareId, { workspaceId, activeOnly: true });
  }

  async searchAttachments(
    searchParams: SearchDTO,
    opts: {
      userId: string;
      userRole: string | null;
      workspaceId: string;
    },
  ) {
    const query = searchParams.query.trim();
    if (!query) {
      return { items: [] };
    }

    const limit = searchParams.limit || 25;
    const offset = searchParams.offset || 0;

    let attachmentsQuery = this.db
      .selectFrom('attachments')
      .innerJoin('pages', 'pages.id', 'attachments.pageId')
      .innerJoin('spaces', 'spaces.id', 'pages.spaceId')
      .select([
        'attachments.id',
        'attachments.fileName',
        'attachments.pageId',
        'attachments.creatorId',
        'attachments.createdAt',
        'attachments.updatedAt',
        'spaces.id as spaceId',
        'spaces.name as spaceName',
        'spaces.slug as spaceSlug',
        'spaces.logo as spaceIcon',
        'pages.title as pageTitle',
        'pages.slugId as pageSlugId',
      ])
      .where('attachments.workspaceId', '=', opts.workspaceId)
      .where('attachments.deletedAt', 'is', null)
      .where('attachments.type', '=', 'file')
      .where('pages.workspaceId', '=', opts.workspaceId)
      .where('pages.deletedAt', 'is', null)
      .where('attachments.fileName', 'ilike', `%${query}%`)
      .$if(Boolean(searchParams.creatorId), (qb) =>
        qb.where('attachments.creatorId', '=', searchParams.creatorId),
      )
      .$if(Boolean(searchParams.modifiedFrom), (qb) =>
        qb.where(
          'attachments.updatedAt',
          '>=',
          new Date(searchParams.modifiedFrom!),
        ),
      )
      .$if(Boolean(searchParams.modifiedTo), (qb) =>
        qb.where(
          'attachments.updatedAt',
          '<',
          modifiedToUpperBound(searchParams.modifiedTo!),
        ),
      )
      .$if(hasLabelFilters(searchParams), (qb) =>
        qb.where(
          sql<boolean>`exists (
            select 1
            from page_labels pl
            inner join labels l on l.id = pl.label_id
            where pl.page_id = pages.id
              and l.workspace_id = ${opts.workspaceId}
              and l.type = ${LabelType.PAGE}
              and (
                ${searchParams.labelIds?.length ? sql`l.id in (${sql.join(searchParams.labelIds.map((id) => sql`${id}`))})` : sql`false`}
                or
                ${searchParams.labelNames?.length ? sql`l.name in (${sql.join(searchParams.labelNames.map((name) => sql`${name}`))})` : sql`false`}
              )
          )`,
        ),
      );

    if (searchParams.spaceId) {
      attachmentsQuery = attachmentsQuery.where(
        'pages.spaceId',
        '=',
        searchParams.spaceId,
      );
    } else if (opts.userRole !== UserRole.OWNER) {
      attachmentsQuery = attachmentsQuery.where(
        'pages.spaceId',
        'in',
        this.spaceMemberRepo.getUserSpaceIdsQuery(opts.userId),
      );
    }

    if (opts.userRole !== UserRole.OWNER) {
      attachmentsQuery = attachmentsQuery.where(
        this.pagePermissionRepo.readablePageListFilter(opts.userId),
      );
    }

    const attachments = await attachmentsQuery
      .orderBy('attachments.fileName', 'asc')
      .orderBy('attachments.id', 'asc')
      .limit(limit)
      .offset(offset)
      .execute();

    return {
      items: attachments.map((item) => ({
        id: item.id,
        fileName: item.fileName,
        pageId: item.pageId,
        creatorId: item.creatorId,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        rank: 0,
        highlight: '',
        space: {
          id: item.spaceId,
          name: item.spaceName,
          slug: item.spaceSlug,
          icon: item.spaceIcon,
        },
        page: {
          id: item.pageId,
          title: item.pageTitle,
          slugId: item.pageSlugId,
        },
      })),
    };
  }

  async searchSuggestions(
    suggestion: SearchSuggestionDTO,
    userId: string,
    workspaceId: string,
  ) {
    let users = [];
    let groups = [];
    let pages = [];

    const limit = suggestion?.limit || 10;
    const query = suggestion.query.toLowerCase().trim();

    const recentIds = suggestion.recentMentionUserIds;
    const showRecent =
      suggestion.includeUsers && !query && Array.isArray(recentIds);
    if (showRecent) {
      // A selection can precede autosave or repeat an existing mention without
      // generating another notification. Recheck local IDs against active users.
      const recent = await sql`
        WITH candidates AS (
          SELECT user_id, created_at, NULL::bigint AS position
          FROM notifications
          WHERE workspace_id = ${workspaceId} AND actor_id = ${userId}
            AND type IN ('page.user_mention', 'comment.user_mention')
          UNION ALL
          SELECT id, NULL, ord FROM unnest(${recentIds}::uuid[]) WITH ORDINALITY AS local(id, ord)
        )
        SELECT u.id, u.name, u.email, u.avatar_url
        FROM candidates c JOIN users u ON u.id = c.user_id
        WHERE u.workspace_id = ${workspaceId} AND u.id <> ${userId}
          AND u.deleted_at IS NULL AND u.deactivated_at IS NULL
        GROUP BY u.id
        ORDER BY min(c.position) ASC NULLS LAST, max(c.created_at) DESC, u.id
        LIMIT 10
      `.execute(this.db);
      users = recent.rows;
    }
    const hasRecentMentions = users.length > 0;

    if (suggestion.includeUsers && !hasRecentMentions) {
      let userQuery = this.db
        .selectFrom('users')
        .select(['id', 'name', 'email', 'avatarUrl'])
        .where('workspaceId', '=', workspaceId)
        .where('deletedAt', 'is', null)
        .where((eb) =>
          eb.or([
            eb(
              sql`LOWER(f_unaccent(users.name))`,
              'like',
              sql`LOWER(f_unaccent(${`%${query}%`}))`,
            ),
            eb(sql`users.email`, 'ilike', sql`f_unaccent(${`%${query}%`})`),
          ]),
        )
        .limit(limit);

      if (suggestion.excludeDeactivatedUsers || showRecent) {
        userQuery = userQuery.where('deactivatedAt', 'is', null);
      }
      if (showRecent) userQuery = userQuery.where('id', '!=', userId);

      users = await userQuery.execute();
    }

    if (suggestion.includeGroups) {
      groups = await this.db
        .selectFrom('groups')
        .select(['id', 'name', 'description'])
        .where((eb) =>
          eb(
            sql`LOWER(f_unaccent(groups.name))`,
            'like',
            sql`LOWER(f_unaccent(${`%${query}%`}))`,
          ),
        )
        .where('workspaceId', '=', workspaceId)
        .limit(limit)
        .execute();
    }

    if (suggestion.includePages) {
      let pageSearch = this.db
        .selectFrom('pages')
        .select(['id', 'slugId', 'title', 'icon', 'spaceId'])
        .select((eb) => this.pageRepo.withSpace(eb))
        .where((eb) =>
          eb(
            sql`LOWER(f_unaccent(pages.title))`,
            'like',
            sql`LOWER(f_unaccent(${`%${query}%`}))`,
          ),
        )
        .where('deletedAt', 'is', null)
        .where('workspaceId', '=', workspaceId)
        .limit(limit);

      const userSpaceIds = await this.spaceMemberRepo.getUserSpaceIds(userId);

      if (userSpaceIds?.length > 0) {
        pageSearch = pageSearch.where('spaceId', 'in', userSpaceIds);

        if (suggestion?.spaceId) {
          pageSearch = pageSearch.orderBy(
            sql`CASE WHEN pages."space_id" = ${suggestion.spaceId} THEN 0 ELSE 1 END`,
            'asc',
          );
        }

        pages = await pageSearch.execute();
      }

      if (pages.length > 0) {
        const pageIds = pages.map((p) => p.id);
        const accessibleIds =
          await this.pagePermissionRepo.filterAccessiblePageIds({
            pageIds,
            userId,
          });
        const accessibleSet = new Set(accessibleIds);
        pages = pages.filter((p) => accessibleSet.has(p.id));
      }
    }

    return { users, groups, pages, ...(showRecent && { hasRecentMentions }) };
  }

  async resolvePages(pageIds: string[], userId: string, workspaceId: string) {
    const ids = [...new Set(pageIds)];
    if (!ids.length) return { pages: [] };
    const spaceIds = await this.spaceMemberRepo.getUserSpaceIds(userId);
    if (!spaceIds?.length) return { pages: [] };

    const pages = await this.db
      .selectFrom('pages')
      .select(['id', 'slugId', 'title', 'icon', 'spaceId'])
      .select((eb) => this.pageRepo.withSpace(eb))
      .where('id', 'in', ids)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .where('spaceId', 'in', spaceIds)
      .execute();
    if (!pages.length) return { pages: [] };

    const accessible = new Set(
      await this.pagePermissionRepo.filterAccessiblePageIds({
        pageIds: pages.map((page) => page.id),
        userId,
      }),
    );
    return { pages: pages.filter((page) => accessible.has(page.id)) };
  }
}
