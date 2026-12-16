import { Hocuspocus } from '@hocuspocus/server';
import { IncomingMessage } from 'http';
import WebSocket from 'ws';
import { AuthenticationExtension } from './extensions/authentication.extension';
import { PersistenceExtension } from './extensions/persistence.extension';
import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { SPACE_ACCESS_CHANGED } from '../common/events/space-access-events';
import { EnvironmentService } from '../integrations/environment/environment.service';
import {
  createRetryStrategy,
  parseRedisUrl,
  RedisConfig,
} from '../common/helpers';
import {
  RedisSyncExtension,
  SerializedHTTPRequest,
} from './extensions/redis-sync';
import { WsSocketWrapper } from './extensions/redis-sync/ws-socket-wrapper';
import RedisClient from 'ioredis';
import type { CollabAccessChange } from './extensions/redis-sync/redis-sync.types';
import { pack, unpack } from 'msgpackr';
import { nanoid } from 'nanoid';
import * as os from 'node:os';
import { CollabWsAdapter } from './adapter/collab-ws.adapter';
import {
  CollaborationHandler,
  CollabEventHandlers,
} from './collaboration.handler';
import type { PageEditOp, PageEditOutcome } from './page-edit/page-edit.types';
import { User } from '@akasha/db/types/entity.types';

@Injectable()
export class CollaborationGateway {
  private readonly logger = new Logger(CollaborationGateway.name);
  private readonly hocuspocus: Hocuspocus;
  private redisConfig: RedisConfig;
  // @ts-ignore
  private readonly redisSync: RedisSyncExtension<CollabEventHandlers> | null =
    null;
  private readonly withRedis: boolean;

  constructor(
    private authenticationExtension: AuthenticationExtension,
    private persistenceExtension: PersistenceExtension,
    private environmentService: EnvironmentService,
    private collabEventsService: CollaborationHandler,
  ) {
    this.redisConfig = parseRedisUrl(this.environmentService.getRedisUrl());
    this.withRedis = !this.environmentService.isCollabDisableRedis();

    this.hocuspocus = new Hocuspocus({
      debounce: 10000,
      maxDebounce: 45000,
      unloadImmediately: false,
      extensions: [this.authenticationExtension, this.persistenceExtension],
    });

    if (this.withRedis) {
      // @ts-ignore
      this.redisSync = new RedisSyncExtension({
        redis: new RedisClient({
          ...this.redisConfig,
          retryStrategy: createRetryStrategy(),
        }),
        serverId: `collab-${os?.hostname()}-${nanoid(10)}`,
        prefix: 'collab',
        pack,
        unpack,
        // @ts-ignore
        customEvents: this.collabEventsService.getHandlers(this.hocuspocus),
        onAccessChange: (change: CollabAccessChange) => {
          void this.recheckSpaceConnections(change);
        },
      });
      this.hocuspocus.configuration.extensions.push(this.redisSync);
      // @ts-ignore
      this.redisSync.onConfigure({ instance: this.hocuspocus });
    }
  }

  private serializeRequest(request: IncomingMessage): SerializedHTTPRequest {
    return {
      method: request.method ?? 'GET',
      url: request.url ?? '/',
      headers: {
        'sec-websocket-key': request.headers['sec-websocket-key'] ?? '',
        'sec-websocket-protocol':
          request.headers['sec-websocket-protocol'] ?? '',
      },
      socket: { remoteAddress: request.socket?.remoteAddress ?? '' },
    };
  }

  handleConnection(client: WebSocket, request: IncomingMessage): any {
    if (this.redisSync) {
      const serializedHTTPRequest = this.serializeRequest(request);
      const socketId = serializedHTTPRequest.headers['sec-websocket-key'];

      const wrappedSocket = new WsSocketWrapper(client);

      this.redisSync.onSocketOpen(wrappedSocket as any, serializedHTTPRequest);

      client.on('message', (data: ArrayBuffer) => {
        this.redisSync!.onSocketMessage(
          wrappedSocket as any,
          serializedHTTPRequest,
          data,
        );
      });

      client.on('close', (code: number, reason: Buffer) => {
        this.redisSync!.onSocketClose(
          socketId,
          code,
          reason.buffer as ArrayBuffer,
        );
      });

      client.on('pong', (data: Buffer) => {
        wrappedSocket.emit('pong', data);
      });
    } else {
      this.hocuspocus.handleConnection(client, request);
    }
  }

  @OnEvent(SPACE_ACCESS_CHANGED)
  async notifyAccessChange(change: CollabAccessChange): Promise<void> {
    await this.recheckSpaceConnections(change);
    if (this.redisSync) {
      try {
        await this.redisSync.publishAccessChange(change);
      } catch (err) {
        this.logger.error(
          { err, spaceId: change.spaceId },
          'Failed to broadcast collaboration access change',
        );
      }
    }
  }

  private async recheckSpaceConnections(change: CollabAccessChange) {
    const pending: Promise<void>[] = [];
    const affected = change.userIds && new Set(change.userIds);
    const pages =
      change.pageIds && new Set(change.pageIds.map((id) => `page.${id}`));
    for (const document of this.hocuspocus.documents.values()) {
      if (pages && !pages.has(document.name)) continue;
      for (const connection of document.getConnections()) {
        const context = connection.context;
        if (
          !context?.user ||
          (change.spaceId && context.spaceId !== change.spaceId)
        )
          continue;
        if (affected && !affected.has(context.user.id)) continue;
        if (!affected && !pages && !context.assignedOnly) continue;
        pending.push(
          this.authenticationExtension.recheckConnection(connection),
        );
      }
    }
    await Promise.all(pending);
  }

  getConnectionCount() {
    return this.hocuspocus.getConnectionsCount();
  }

  getDocumentCount() {
    return this.hocuspocus.getDocumentsCount();
  }

  handleYjsEvent<TName extends keyof CollabEventHandlers>(
    eventName: TName,
    documentName: string,
    payload: Parameters<CollabEventHandlers[TName]>[1],
  ) {
    return this.redisSync?.handleEvent(eventName, documentName, payload);
  }

  async getDocumentJson(documentName: string, user: User): Promise<any> {
    if (this.redisSync) {
      return this.redisSync.handleEvent('getDocumentJson', documentName, {
        user,
      });
    }
    return this.collabEventsService
      .getHandlers(this.hocuspocus)
      .getDocumentJson(documentName, { user });
  }

  async editPageContent(
    documentName: string,
    ops: PageEditOp[],
    user: User,
  ): Promise<PageEditOutcome[]> {
    if (this.redisSync) {
      return this.redisSync.handleEvent('editPageContent', documentName, {
        ops,
        user,
      });
    }
    return this.collabEventsService
      .getHandlers(this.hocuspocus)
      .editPageContent(documentName, { ops, user });
  }

  openDirectConnection(documentName: string, context?: any) {
    return this.hocuspocus.openDirectConnection(documentName, context);
  }

  async lockDocument(documentName: string) {
    return this.redisSync.lockDocument(documentName);
  }

  async releaseLock(documentName: string) {
    return this.redisSync.releaseLock(documentName);
  }

  async destroy(collabWsAdapter: CollabWsAdapter): Promise<void> {
    // eslint-disable-next-line no-async-promise-executor
    await new Promise(async (resolve) => {
      try {
        this.hocuspocus.configuration.extensions.push({
          async afterUnloadDocument({ instance }) {
            if (instance.getDocumentsCount() === 0) resolve('');
          },
        });

        collabWsAdapter?.close();

        if (this.hocuspocus.getDocumentsCount() === 0) resolve('');
        this.hocuspocus.closeConnections();
      } catch (error) {
        this.logger.error(
          { op: 'destroy', err: error },
          'Failed to shut down collaboration connections',
        );
      }
    });

    await this.hocuspocus.hooks('onDestroy', { instance: this.hocuspocus });
  }
}
