import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { UserRepo } from '@akasha/db/repos/user/user.repo';
import { KyselyTransaction } from '@akasha/db/types/kysely.types';
import { User } from '@akasha/db/types/entity.types';
import { UserRole } from '../../common/helpers/types/permission';
import { UserType } from '../../common/auth/user-type';

export function agentUserEmail(agentId: string): string {
  return `agent-user-${agentId.trim()}@akasha.net`.toLowerCase();
}

@Injectable()
export class AgentUserService {
  constructor(private readonly userRepo: UserRepo) {}

  async create(
    name: string,
    workspaceId: string,
    trx: KyselyTransaction,
    agentId?: string,
  ): Promise<User> {
    return this.userRepo.insertAgentUser(
      {
        email: agentUserEmail(agentId ?? randomUUID()),
        name,
        workspaceId,
        role: UserRole.MEMBER,
      },
      trx,
    );
  }

  async requireActive(
    userId: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<User> {
    const user = await this.userRepo.findById(userId, workspaceId, { trx });
    if (
      !user ||
      user.userType !== UserType.AGENT ||
      user.deletedAt ||
      user.deactivatedAt
    ) {
      throw new NotFoundException('Agent user not found');
    }
    return user;
  }

  async rename(
    userId: string,
    workspaceId: string,
    name: string,
    trx: KyselyTransaction,
  ): Promise<void> {
    await this.requireActive(userId, workspaceId, trx);
    await this.userRepo.updateUser({ name }, userId, workspaceId, trx);
  }

  async softDelete(
    userId: string,
    workspaceId: string,
    trx: KyselyTransaction,
  ): Promise<void> {
    await this.requireActive(userId, workspaceId, trx);
    await this.userRepo.updateUser(
      { deletedAt: new Date() },
      userId,
      workspaceId,
      trx,
    );
  }
}
