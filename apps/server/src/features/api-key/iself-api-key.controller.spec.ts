import { ValidationPipe } from '@nestjs/common';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { EnvironmentService } from '../../integrations/environment/environment.service';
import { ApiKeyService } from './api-key.service';
import { IselfApiKeyController } from './iself-api-key.controller';

const secret = 'test-platform-secret';
const workspace = { id: 'workspace-1' };
const url = '/api/iself/api-keys/public/rotate';

describe('iSelf Agent Key rotation endpoint', () => {
  let app: NestFastifyApplication;
  const getIselfApiKeySecret = jest.fn();
  const rotate = jest
    .fn()
    .mockResolvedValue({ id: 'key-id', token: 'new-token' });

  const send = (
    headers: Record<string, string> = {},
    payload: Record<string, unknown> = { agent_id: 'ext-agent-42' },
  ) => app.inject({ method: 'POST', url, headers, payload });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [IselfApiKeyController],
      providers: [
        {
          provide: ApiKeyService,
          useValue: { rotateAgentApiKeyForPlatform: rotate },
        },
        { provide: EnvironmentService, useValue: { getIselfApiKeySecret } },
      ],
    }).compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
      { logger: false },
    );
    app
      .getHttpAdapter()
      .getInstance()
      .addHook('onRequest', (req, _, done) => {
        Object.assign(req.raw, { workspace });
        done();
      });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
  });

  beforeEach(() => {
    rotate.mockClear();
    getIselfApiKeySecret.mockReturnValue(secret);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('复用平台密钥认证，按服务端解析的工作区和 agent_id 轮换', async () => {
    const res = await send(
      { 'x-iself-secret': secret },
      { agent_id: ' ext-agent-42 ', workspaceId: 'other-workspace' },
    );
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id: 'key-id', token: 'new-token' });
    expect(rotate).toHaveBeenCalledWith({
      agentId: 'ext-agent-42',
      workspaceId: workspace.id,
    });
  });

  it('拒绝缺失或错误的共享密钥，以及服务端未配置的情况', async () => {
    expect((await send()).statusCode).toBe(401);
    expect((await send({ 'x-iself-secret': 'wrong' })).statusCode).toBe(401);
    getIselfApiKeySecret.mockReturnValue('');
    expect((await send({ 'x-iself-secret': secret })).statusCode).toBe(503);
    expect(rotate).not.toHaveBeenCalled();
  });

  it('拒绝用 apiKeyId 替代 agent_id，或传入空白 agent_id', async () => {
    const headers = { 'x-iself-secret': secret };
    expect((await send(headers, { apiKeyId: 'key-id' })).statusCode).toBe(400);
    expect((await send(headers, { agent_id: ' ' })).statusCode).toBe(400);
    expect(rotate).not.toHaveBeenCalled();
  });
});
