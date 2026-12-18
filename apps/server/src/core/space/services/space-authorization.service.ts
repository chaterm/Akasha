import { Injectable } from '@nestjs/common';
import { SpaceMemberRepo } from '@akasha/db/repos/space/space-member.repo';
import { SpaceRepo } from '@akasha/db/repos/space/space.repo';
import {
  SpaceRole,
  isWorkspaceAdmin,
} from '../../../common/helpers/types/permission';

export type RobotKnowledgeSpaceScope = {
  boundSpaceIds: readonly string[];
};

@Injectable()
export class SpaceAuthorizationService {
  constructor(
    private readonly spaceMemberRepo: SpaceMemberRepo,
    private readonly spaceRepo: SpaceRepo,
  ) {}

  async filterReadableSpaceIds(input: {
    user: { id: string; role: string; workspaceId: string };
    spaceIds: string[];
    robotScope?: RobotKnowledgeSpaceScope;
  }): Promise<string[]> {
    let spaceIds = input.spaceIds;
    if (spaceIds.length === 0) return [];

    // Robot credentials never extend access to another user's personal space,
    // including for workspace admins or users who have a space role there.
    if (input.robotScope) {
      const eligible = new Set(
        await this.spaceRepo.filterSharedOrOwnedSpaceIds({
          workspaceId: input.user.workspaceId,
          userId: input.user.id,
          spaceIds,
        }),
      );
      spaceIds = spaceIds.filter((spaceId) => eligible.has(spaceId));
    }

    if (spaceIds.length === 0 || isWorkspaceAdmin(input.user.role)) {
      return spaceIds;
    }

    const bound = new Set(input.robotScope?.boundSpaceIds);
    const unchecked = spaceIds.filter((spaceId) => !bound.has(spaceId));
    if (unchecked.length === 0) return spaceIds;

    const roles = await this.spaceMemberRepo.findUserSpaceRolesForSpaces({
      userId: input.user.id,
      spaceIds: unchecked,
    });
    const readableRoles = new Set<string>([
      SpaceRole.ADMIN,
      SpaceRole.WRITER,
      SpaceRole.READER,
      SpaceRole.COLLABORATOR,
    ]);
    const readableSpaceIds = new Set(
      roles
        .filter((role) => readableRoles.has(role.role))
        .map((role) => role.spaceId),
    );

    return spaceIds.filter(
      (spaceId) => bound.has(spaceId) || readableSpaceIds.has(spaceId),
    );
  }
}
