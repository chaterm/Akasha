import { Injectable, Logger } from '@nestjs/common';
import { PagePermissionRepo } from '@akasha/db/repos/page/page-permission.repo';
import { PageRepo } from '@akasha/db/repos/page/page.repo';
import { UserRepo } from '@akasha/db/repos/user/user.repo';
import { UserRole } from '../../../common/helpers/types/permission';
import {
  type RobotKnowledgeSpaceScope,
  SpaceAuthorizationService,
} from '../../../core/space/services/space-authorization.service';
import { KnowledgeAuthorizationCache } from './knowledge-source-authorization.cache';

@Injectable()
export class KnowledgeSourceAuthorizationService {
  private readonly logger = new Logger(
    KnowledgeSourceAuthorizationService.name,
  );

  constructor(
    private readonly pageRepo: PageRepo,
    private readonly userRepo: UserRepo,
    private readonly pagePermissionRepo: PagePermissionRepo,
    private readonly spaceAuthorization: SpaceAuthorizationService,
  ) {}

  async filterReadableSources(input: {
    workspaceId: string;
    userId: string;
    robotScope?: RobotKnowledgeSpaceScope;
    sourcePageIds: string[];
    cache?: KnowledgeAuthorizationCache;
  }): Promise<string[]> {
    if (input.sourcePageIds.length === 0) return [];

    const cache = input.cache;
    try {
      cache?.assertScope(input.workspaceId, input.userId);

      const { knownReadable, unknown } = cache
        ? cache.partitionPages(input.sourcePageIds)
        : { knownReadable: new Set<string>(), unknown: input.sourcePageIds };
      if (unknown.length === 0) {
        return input.sourcePageIds.filter((pageId) =>
          knownReadable.has(pageId),
        );
      }

      const readable = new Set<string>(knownReadable);
      const freshlyReadable = await this.resolveReadable({
        workspaceId: input.workspaceId,
        userId: input.userId,
        robotScope: input.robotScope,
        pageIds: unknown,
        cache,
      });
      freshlyReadable.forEach((pageId) => readable.add(pageId));

      return input.sourcePageIds.filter((pageId) => readable.has(pageId));
    } catch (error) {
      this.logger.error({
        event: 'knowledge_source_authorization_failed',
        userId: input.userId,
        chatId: cache?.getChatId(),
        sourcePageCount: input.sourcePageIds.length,
        errorType: error instanceof Error ? error.name : typeof error,
        stack: errorStackWithoutMessage(error),
      });
      return [];
    }
  }

  private async resolveReadable(input: {
    workspaceId: string;
    userId: string;
    robotScope?: RobotKnowledgeSpaceScope;
    pageIds: string[];
    cache?: KnowledgeAuthorizationCache;
  }): Promise<Set<string>> {
    const cache = input.cache;

    const pages = await this.pageRepo.findExistingPageRefs({
      workspaceId: input.workspaceId,
      pageIds: input.pageIds,
    });
    const existingPages = pages.filter((page) => page.deletedAt === null);

    if (existingPages.length === 0) {
      cache?.recordPages(input.pageIds, new Set());
      return new Set();
    }

    const user = cache
      ? await cache.getUser(() =>
          this.userRepo.findById(input.userId, input.workspaceId),
        )
      : await this.userRepo.findById(input.userId, input.workspaceId);
    if (!user) {
      cache?.recordPages(input.pageIds, new Set());
      return new Set();
    }

    if (user.role === UserRole.OWNER && !input.robotScope) {
      const readable = new Set(existingPages.map((page) => page.id));
      cache?.recordPages(input.pageIds, readable);
      return readable;
    }

    const readableSpaceSet = new Set(
      await this.resolveReadableSpaceIds({
        user,
        spaceIds: unique(existingPages.map((page) => page.spaceId)),
        robotScope: input.robotScope,
        cache,
      }),
    );
    const pagesInReadableSpaces = existingPages.filter((page) =>
      readableSpaceSet.has(page.spaceId),
    );

    const readable = new Set<string>();
    if (user.role === UserRole.OWNER) {
      pagesInReadableSpaces.forEach(({ id }) => readable.add(id));
      cache?.recordPages(input.pageIds, readable);
      return readable;
    }

    for (const [spaceId, spacePages] of groupBy(
      pagesInReadableSpaces,
      (page) => page.spaceId,
    )) {
      const allowedPageIds =
        await this.pagePermissionRepo.filterAccessiblePageIds({
          pageIds: spacePages.map((page) => page.id),
          userId: input.userId,
          spaceId,
        });
      allowedPageIds.forEach((pageId) => readable.add(pageId));
    }

    cache?.recordPages(input.pageIds, readable);
    return readable;
  }

  private async resolveReadableSpaceIds(input: {
    user: { id: string; role: string; workspaceId: string };
    spaceIds: string[];
    robotScope?: RobotKnowledgeSpaceScope;
    cache?: KnowledgeAuthorizationCache;
  }): Promise<string[]> {
    const cache = input.cache;
    const filterSpaces = (spaceIds: string[]) =>
      this.spaceAuthorization.filterReadableSpaceIds({
        user: input.user,
        spaceIds,
        ...(input.robotScope ? { robotScope: input.robotScope } : {}),
      });
    if (!cache) return filterSpaces(input.spaceIds);

    const { knownReadable, unknown } = cache.partitionSpaces(input.spaceIds);
    if (unknown.length === 0) {
      return [...knownReadable];
    }

    const freshReadable = await filterSpaces(unknown);
    cache.recordSpaces(unknown, new Set(freshReadable));
    return [...knownReadable, ...freshReadable];
  }
}

function errorStackWithoutMessage(error: unknown): string | undefined {
  if (!(error instanceof Error) || !error.stack) return undefined;
  return error.stack.split('\n').slice(1).join('\n') || undefined;
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function groupBy<T>(
  values: T[],
  keyOf: (value: T) => string,
): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const value of values) {
    const key = keyOf(value);
    const group = grouped.get(key) ?? [];
    group.push(value);
    grouped.set(key, group);
  }
  return grouped;
}
