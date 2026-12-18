import {
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { getApiKeyAccess } from '../../common/auth/api-key-access';
import { ApiKeyType } from '../../common/auth/api-key-type';
import {
  generateApiKeyCredential,
  hashApiKeyCredential,
} from '../../common/auth/api-key-credential';
import { UserType } from '../../common/auth/user-type';
import { UserRole } from '../../common/helpers/types/permission';
import { ApiKeyService } from './api-key.service';

describe('ApiKeyService', () => {
  const makeService = (overrides: Record<string, any> = {}) => {
    const apiKeyRepo = {
      findById: jest.fn(),
      findByCredentialHash: jest.fn(),
      updateLastUsed: jest.fn().mockResolvedValue(undefined),
      transaction: jest.fn((work) => work({})),
      findActiveAgentByName: jest.fn().mockResolvedValue(undefined),
      create: jest.fn(),
      findSpaceIdsByApiKeyId: jest.fn().mockResolvedValue([]),
      ...overrides.apiKeyRepo,
    };
    const userRepo = {
      findById: jest.fn(),
      findWorkspaceOwner: jest.fn(),
      ...overrides.userRepo,
    };
    const workspaceRepo = {
      findById: jest.fn().mockResolvedValue({ id: 'workspace-1' }),
      ...overrides.workspaceRepo,
    };
    const spaceRepo = {
      findPersonalSpacesForUser: jest.fn().mockResolvedValue([]),
      ...overrides.spaceRepo,
    };
    const agentUserService = {
      create: jest.fn(),
      requireActive: jest.fn(),
      rename: jest.fn(),
      softDelete: jest.fn(),
      ...overrides.agentUserService,
    };
    const spaceMemberRepo = {
      removeAllDirectMembershipsForUser: jest.fn(),
      ...overrides.spaceMemberRepo,
    };
    return {
      apiKeyRepo,
      userRepo,
      agentUserService,
      service: new ApiKeyService(
        apiKeyRepo as any,
        userRepo as any,
        workspaceRepo as any,
        spaceRepo as any,
        agentUserService as any,
        spaceMemberRepo as any,
        { log: jest.fn() } as any,
      ),
    };
  };

  it('保留个人密钥现有的个人空间认证上下文', async () => {
    const { service, apiKeyRepo, userRepo } = makeService({
      spaceRepo: {
        findPersonalSpacesForUser: jest
          .fn()
          .mockResolvedValue([{ id: 'personal-1', isDefaultPersonal: true }]),
      },
    });
    apiKeyRepo.findByCredentialHash.mockResolvedValue({
      id: 'key-1',
      creatorId: 'user-1',
      workspaceId: 'workspace-1',
      keyType: ApiKeyType.PERSONAL,
      expiresAt: null,
    });
    userRepo.findById.mockResolvedValue({
      id: 'user-1',
      workspaceId: 'workspace-1',
      userType: UserType.NORMAL,
      deletedAt: null,
      deactivatedAt: null,
    });

    const token = generateApiKeyCredential();
    const result = await service.validatePersonalApiKey(token, 'workspace-1');
    expect(apiKeyRepo.findByCredentialHash).toHaveBeenCalledWith(
      hashApiKeyCredential(token),
      'workspace-1',
    );
    expect(userRepo.findById).toHaveBeenCalledWith('user-1', 'workspace-1');
    expect(getApiKeyAccess(result.user)).toEqual({
      apiKeyId: 'key-1',
      personalSpaceId: 'personal-1',
      personalSpaceIds: ['personal-1'],
      keyType: ApiKeyType.PERSONAL,
    });
  });

  it('拒绝用智能体密钥作为 Bearer 凭证认证请求', async () => {
    const { service, apiKeyRepo } = makeService();
    apiKeyRepo.findByCredentialHash.mockResolvedValue({
      id: 'agent-key-1',
      keyType: ApiKeyType.AGENT,
      agentUserId: 'agent-user-1',
      credentialVersion: '2000',
    });

    await expect(
      service.validatePersonalApiKey(generateApiKeyCredential(), 'workspace-1'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('轮换智能体密钥时只保留新值，保留智能体身份和空间范围', async () => {
    const workspaceId = 'workspace-1';
    const oldToken = generateApiKeyCredential();
    let currentHash = hashApiKeyCredential(oldToken);
    const key = {
      id: 'agent-key-1',
      keyType: ApiKeyType.AGENT,
      agentUserId: 'agent-user-1',
      credentialVersion: 2000,
    };
    const { service, apiKeyRepo, userRepo } = makeService({
      apiKeyRepo: {
        findByIdForUpdate: jest.fn().mockResolvedValue(key),
        findSpaceIdsByApiKeyId: jest.fn().mockResolvedValue(['space-1']),
        rotateAgentCredential: jest.fn(async (_id, _workspaceId, credential) => {
          currentHash = credential.credentialHash;
          key.credentialVersion = credential.credentialVersion;
          return key;
        }),
      },
    });
    apiKeyRepo.findByCredentialHash.mockImplementation(async (hash, workspace) =>
      hash === currentHash && workspace === workspaceId ? key : undefined,
    );
    userRepo.findById.mockImplementation(async (id) => ({
      id,
      userType: id === 'owner-1' ? UserType.NORMAL : UserType.AGENT,
      role: UserRole.OWNER,
      deletedAt: null,
      deactivatedAt: null,
    }));

    const result = await service.rotatePublicApiKey({
      apiKeyId: key.id,
      workspaceId,
      userId: 'owner-1',
    });
    expect(result.token).not.toBe(oldToken);
    expect(result).not.toHaveProperty('credentialHash');
    await expect(
      service.validateAgentApiKeyScope(oldToken, workspaceId),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      service.validateAgentApiKeyScope(result.token, 'other-workspace'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      service.validateAgentApiKeyScope(result.token, workspaceId),
    ).resolves.toEqual({
      apiKeyId: key.id,
      credentialVersion: key.credentialVersion,
      agentUser: expect.objectContaining({ id: 'agent-user-1' }),
      workspace: { id: workspaceId },
      spaceIds: ['space-1'],
    });
  });

  it('拒绝把个人密钥当作范围凭证', async () => {
    const { service, apiKeyRepo } = makeService();
    apiKeyRepo.findByCredentialHash.mockResolvedValue({
      id: 'personal-key-1',
      keyType: ApiKeyType.PERSONAL,
      agentUserId: null,
    });

    await expect(
      service.validateAgentApiKeyScope(generateApiKeyCredential(), 'workspace-1'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('已过期的个人密钥不能认证', async () => {
    const { service, apiKeyRepo } = makeService();
    apiKeyRepo.findByCredentialHash.mockResolvedValue({
      keyType: ApiKeyType.PERSONAL,
      expiresAt: new Date(0),
    });

    await expect(
      service.validatePersonalApiKey(generateApiKeyCredential()),
    ).rejects.toThrow('API key has expired');
  });

  it('新签发的个人密钥只在持久层保存哈希', async () => {
    const { service, apiKeyRepo, userRepo } = makeService();
    userRepo.findById.mockResolvedValue({ id: 'user-1', userType: UserType.NORMAL });
    apiKeyRepo.create.mockResolvedValue({ id: 'key-1' });

    const result = await service.createApiKey({
      name: 'integration',
      creatorId: 'user-1',
      workspaceId: 'workspace-1',
    });

    expect(result.token).toMatch(/^ak_[A-Za-z0-9_-]{43}$/);
    expect(result).not.toHaveProperty('credentialHash');
    expect(apiKeyRepo.create).toHaveBeenCalledWith({
      name: 'integration',
      creatorId: 'user-1',
      workspaceId: 'workspace-1',
      keyType: ApiKeyType.PERSONAL,
      expiresAt: null,
      agentUserId: null,
      credentialVersion: null,
      credentialHash: hashApiKeyCredential(result.token),
    });
  });

  it('由工作区所有者创建永久且初始无空间的智能体密钥', async () => {
    const { service, userRepo, agentUserService, apiKeyRepo } =
      makeService();
    userRepo.findById.mockResolvedValue({
      id: 'owner-1',
      role: UserRole.OWNER,
      userType: UserType.NORMAL,
      deletedAt: null,
      deactivatedAt: null,
    });
    agentUserService.create.mockResolvedValue({
      id: 'agent-user-1',
      userType: UserType.AGENT,
    });
    apiKeyRepo.create.mockResolvedValue({ id: 'agent-key-1' });

    const result = await service.createPublicApiKey({
      name: '检索智能体',
      creatorId: 'owner-1',
      workspaceId: 'workspace-1',
    });
    expect(result).toEqual(
      expect.objectContaining({
        id: 'agent-key-1',
        token: expect.stringMatching(/^ak_[A-Za-z0-9_-]{43}$/),
        spaces: [],
      }),
    );
    expect(apiKeyRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        keyType: ApiKeyType.AGENT,
        expiresAt: null,
        agentUserId: 'agent-user-1',
        credentialHash: hashApiKeyCredential(result.token),
      }),
      expect.anything(),
    );
  });

  it('平台间接口自动解析工作区所有者并用 agent_id 作为邮箱标识', async () => {
    const { service, userRepo, agentUserService, apiKeyRepo } =
      makeService();
    userRepo.findWorkspaceOwner.mockResolvedValue({
      id: 'owner-1',
      name: '所有者',
      email: 'owner@akasha.net',
    });
    agentUserService.create.mockResolvedValue({
      id: 'agent-user-1',
      userType: UserType.AGENT,
    });
    apiKeyRepo.create.mockResolvedValue({ id: 'agent-key-1' });

    const result = await service.createAgentApiKeyForPlatform({
      agentId: 'ext-agent-42',
      name: '外部智能体',
      workspaceId: 'workspace-1',
    });

    expect(userRepo.findWorkspaceOwner).toHaveBeenCalledWith('workspace-1');
    expect(agentUserService.create).toHaveBeenCalledWith(
      '外部智能体',
      'workspace-1',
      expect.anything(),
      'ext-agent-42',
    );
    expect(result).toEqual(
      expect.objectContaining({
        id: 'agent-key-1',
        token: expect.stringMatching(/^ak_[A-Za-z0-9_-]{43}$/),
        spaces: [],
        creator: expect.objectContaining({ id: 'owner-1' }),
      }),
    );
  });

  it('平台间接口在找不到工作区所有者时抛出 NotFound', async () => {
    const { service, userRepo } = makeService();
    userRepo.findWorkspaceOwner.mockResolvedValue(undefined);

    await expect(
      service.createAgentApiKeyForPlatform({
        agentId: 'ext-agent-42',
        name: '外部智能体',
        workspaceId: 'workspace-1',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('平台按创建时的 agent_id 原地轮换，旧 token 失效且新 token 保留空间范围', async () => {
    const workspaceId = 'workspace-1';
    const agentUser = { id: 'agent-user-1', userType: UserType.AGENT };
    const key = {
      id: 'agent-key-1',
      workspaceId,
      keyType: ApiKeyType.AGENT,
      agentUserId: agentUser.id,
      credentialVersion: 1000,
    };
    const spaceIds = ['space-1', 'space-2'];
    const oldToken = generateApiKeyCredential();
    let currentHash = hashApiKeyCredential(oldToken);
    const { service, apiKeyRepo, agentUserService, userRepo } = makeService({
      apiKeyRepo: {
        findActiveAgentByEmailForUpdate: jest.fn().mockResolvedValue(key),
        findSpaceIdsByApiKeyId: jest.fn().mockResolvedValue(spaceIds),
        rotateAgentCredential: jest.fn(async (_, __, credential) => {
          currentHash = credential.credentialHash;
          key.credentialVersion = credential.credentialVersion;
          return key;
        }),
      },
    });
    apiKeyRepo.findByCredentialHash.mockImplementation(async (hash, scope) =>
      hash === currentHash && scope === workspaceId ? key : undefined,
    );
    userRepo.findById.mockResolvedValue(agentUser);
    agentUserService.requireActive.mockResolvedValue(agentUser);

    const result = await service.rotateAgentApiKeyForPlatform({
      agentId: '  EXT-Agent-42  ',
      workspaceId,
    });
    expect(apiKeyRepo.findActiveAgentByEmailForUpdate).toHaveBeenCalledWith(
      'agent-user-ext-agent-42@akasha.net',
      workspaceId,
      expect.anything(),
    );
    expect(result.id).toBe(key.id);
    expect(result.credentialVersion).toBeGreaterThan(1000);
    expect(result.token).not.toBe(oldToken);
    expect(result).not.toHaveProperty('credentialHash');
    expect(apiKeyRepo.rotateAgentCredential).toHaveBeenCalledWith(
      key.id,
      workspaceId,
      {
        credentialHash: hashApiKeyCredential(result.token),
        credentialVersion: result.credentialVersion,
      },
      expect.anything(),
    );
    expect(apiKeyRepo.create).not.toHaveBeenCalled();

    await expect(
      service.validateAgentApiKeyScope(oldToken, workspaceId),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      service.validateAgentApiKeyScope(result.token, workspaceId),
    ).resolves.toMatchObject({ apiKeyId: key.id, spaceIds });
  });

  it('当前工作区没有对应的 agent key 时不会更新凭证', async () => {
    const { service, apiKeyRepo } = makeService({
      apiKeyRepo: {
        findActiveAgentByEmailForUpdate: jest.fn().mockResolvedValue(undefined),
        rotateAgentCredential: jest.fn(),
      },
    });
    await expect(
      service.rotateAgentApiKeyForPlatform({
        agentId: 'unknown-agent',
        workspaceId: 'workspace-1',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(apiKeyRepo.rotateAgentCredential).not.toHaveBeenCalled();
  });

  it('owner 可按 apiKeyId 重绑 agent 空间(内部/设置页路径)', async () => {
    const { service, userRepo, apiKeyRepo } = makeService({
      apiKeyRepo: {
        findByIdForUpdate: jest.fn().mockResolvedValue({
          id: 'agent-key-1',
          keyType: ApiKeyType.AGENT,
          agentUserId: 'agent-user-1',
        }),
        findBindableSpaceIds: jest
          .fn()
          .mockResolvedValue(['space-1', 'space-2']),
        replaceAgentSpaceBindings: jest.fn().mockResolvedValue(undefined),
        findBoundSpaces: jest
          .fn()
          .mockResolvedValue([
            { id: 'space-1', name: 'A' },
            { id: 'space-2', name: 'B' },
          ]),
      },
    });
    userRepo.findById.mockResolvedValue({
      id: 'owner-1',
      role: UserRole.OWNER,
      userType: UserType.NORMAL,
      deletedAt: null,
      deactivatedAt: null,
    });

    const result = await service.updateAgentSpaces({
      apiKeyId: 'agent-key-1',
      userId: 'owner-1',
      workspaceId: 'workspace-1',
      spaceIds: ['space-1', 'space-2'],
    });

    expect(apiKeyRepo.replaceAgentSpaceBindings).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKeyId: 'agent-key-1',
        agentUserId: 'agent-user-1',
        spaceIds: ['space-1', 'space-2'],
      }),
      expect.anything(),
    );
    expect(result).toEqual({
      spaces: [
        { id: 'space-1', name: 'A' },
        { id: 'space-2', name: 'B' },
      ],
    });
  });

  it('非 owner 调用 updateAgentSpaces 被拒', async () => {
    const { service, userRepo } = makeService();
    userRepo.findById.mockResolvedValue({
      id: 'member-1',
      role: UserRole.MEMBER,
      userType: UserType.NORMAL,
      deletedAt: null,
      deactivatedAt: null,
    });

    await expect(
      service.updateAgentSpaces({
        apiKeyId: 'agent-key-1',
        userId: 'member-1',
        workspaceId: 'workspace-1',
        spaceIds: ['space-1'],
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
