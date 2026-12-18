import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  SPACE_ACCESS_CHANGED,
  SpaceAccessChange,
} from '../common/events/space-access-events';
import { Server, Socket } from 'socket.io';
import { PagePermissionRepo } from '@akasha/db/repos/page/page-permission.repo';
import { TREE_EVENTS, getSpaceRoomName, getUserRoomName } from './ws.utils';

@Injectable()
export class WsService {
  private server: Server;

  constructor(private readonly pagePermissionRepo: PagePermissionRepo) {}

  setServer(server: Server): void {
    this.server = server;
  }

  @OnEvent(SPACE_ACCESS_CHANGED)
  refreshSpaceTree(change: SpaceAccessChange) {
    if (!this.server || !change.spaceId) return;
    const recipients =
      change.userIds?.map(getUserRoomName) ?? getSpaceRoomName(change.spaceId);
    if (recipients.length === 0) return;
    this.server.to(recipients).emit('message', {
      operation: 'refetchRootTreeNodeEvent',
      spaceId: change.spaceId,
    });
  }

  async handleTreeEvent(client: Socket, data: any): Promise<void> {
    const room = getSpaceRoomName(data.spaceId);

    if (!client.rooms.has(room)) {
      return;
    }

    const [sender] = await this.pagePermissionRepo.getSpaceSocketAccess(
      data.spaceId,
      [client.data.userId],
    );
    if (!sender || sender.assignedOnly) return;

    if (data.operation === 'refetchRootTreeNodeEvent') {
      await this.emitToSpaceExceptUsers(data.spaceId, [client.data.userId], {
        operation: 'refetchRootTreeNodeEvent',
        spaceId: data.spaceId,
      });
      return;
    }

    const pageId = this.extractPageId(data);
    if (!pageId) return;

    await this.broadcastToAuthorizedUsers(
      data.spaceId,
      client.id,
      pageId,
      data,
      true,
    );
  }

  async emitCommentEvent(
    spaceId: string,
    pageId: string,
    data: any,
  ): Promise<void> {
    await this.broadcastToAuthorizedUsers(spaceId, null, pageId, data);
  }

  async emitToUsers(userIds: string[], data: any): Promise<void> {
    if (userIds.length === 0) return;
    const rooms = userIds.map((id) => getUserRoomName(id));
    this.server.to(rooms).emit('message', data);
  }

  async emitToSpaceExceptUsers(
    spaceId: string,
    excludeUserIds: string[],
    data: any,
  ): Promise<void> {
    const room = getSpaceRoomName(spaceId);
    const sockets = await this.server.in(room).fetchSockets();
    const excludeSet = new Set(excludeUserIds);

    const access = await this.pagePermissionRepo.getSpaceSocketAccess(spaceId, [
      ...new Set(
        sockets.map((socket) => socket.data.userId as string).filter(Boolean),
      ),
    ]);
    const byUserId = new Map(access.map((row) => [row.userId, row]));
    for (const socket of sockets) {
      const userId = socket.data.userId as string;
      const member = byUserId.get(userId);
      if (member && !excludeSet.has(userId)) {
        socket.emit(
          'message',
          member.assignedOnly
            ? {
                operation: 'refetchRootTreeNodeEvent',
                spaceId,
              }
            : data,
        );
      }
    }
  }

  isTreeEvent(data: any): boolean {
    return TREE_EVENTS.has(data?.operation) && !!data?.spaceId;
  }

  private async broadcastToAuthorizedUsers(
    spaceId: string,
    excludeSocketId: string | null,
    pageId: string,
    data: any,
    isTreeEvent = false,
  ): Promise<void> {
    const sockets = await this.server
      .in(getSpaceRoomName(spaceId))
      .fetchSockets();

    const otherSockets = excludeSocketId
      ? sockets.filter((s) => s.id !== excludeSocketId)
      : sockets;
    if (otherSockets.length === 0) return;

    const userSocketMap = new Map<string, typeof otherSockets>();
    for (const socket of otherSockets) {
      const userId = socket.data.userId as string;
      if (!userId) continue;
      const existing = userSocketMap.get(userId);
      if (existing) {
        existing.push(socket);
      } else {
        userSocketMap.set(userId, [socket]);
      }
    }

    const candidateUserIds = Array.from(userSocketMap.keys());
    if (candidateUserIds.length === 0) return;

    const access = await this.pagePermissionRepo.getSpaceSocketAccess(
      spaceId,
      candidateUserIds,
    );
    const authorizedUserIds =
      await this.pagePermissionRepo.getUserIdsWithPageAccess(
        pageId,
        access.map((member) => member.userId),
        spaceId,
      );
    const authorizedSet = new Set(authorizedUserIds);
    for (const { userId, assignedOnly } of access) {
      if (!authorizedSet.has(userId)) continue;
      for (const socket of userSocketMap.get(userId) ?? []) {
        // Tree payloads contain the actual parent id. Scoped users only need a refetch.
        socket.emit(
          'message',
          assignedOnly && isTreeEvent
            ? {
                operation: 'refetchRootTreeNodeEvent',
                spaceId,
              }
            : data,
        );
      }
    }
  }

  private extractPageId(data: any): string | null {
    switch (data.operation) {
      case 'addTreeNode':
        return data.payload?.data?.id ?? null;
      case 'moveTreeNode':
        return data.payload?.id ?? null;
      case 'deleteTreeNode':
        return data.payload?.node?.id ?? null;
      case 'updateOne':
        return data.id ?? null;
      default:
        return null;
    }
  }
}
