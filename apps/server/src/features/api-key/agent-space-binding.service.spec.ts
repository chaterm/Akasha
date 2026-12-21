import type { User, Workspace } from '@akasha/db/types/entity.types';
import { SpaceRole, UserRole } from '../../common/helpers/types/permission';
import { AgentSpaceBindingService } from './agent-space-binding.service';

describe('AgentSpaceBindingService.getSpaces', () => {
  const workspace = { id: 'workspace-1' } as Workspace;
  const user = { id: 'user-1', role: UserRole.MEMBER } as User;
  const spaces = [
    {
      id: 'shared-1',
      name: '共享空间',
      personalOwnerId: null,
      isDefaultPersonal: false,
    },
    {
      id: 'private-1',
      name: '自建私有空间',
      personalOwnerId: user.id,
      isDefaultPersonal: false,
    },
    {
      id: 'personal-1',
      name: '默认用户空间',
      personalOwnerId: user.id,
      isDefaultPersonal: true,
    },
  ];
  const boundSpaces = [{ id: 'shared-1', name: '共享空间' }];

  const makeService = () => {
    const apiKeyRepo = {
      findBindableSpaces: jest.fn().mockResolvedValue(spaces),
      findBoundSpaces: jest.fn().mockResolvedValue(boundSpaces),
    };
    const spaceMemberRepo = {
      findUserSpaceRolesForSpaces: jest.fn().mockResolvedValue([]),
    };
    const service = new AgentSpaceBindingService(
      apiKeyRepo as never,
      spaceMemberRepo as never,
      { log: jest.fn() } as never,
    );
    return { service, apiKeyRepo, spaceMemberRepo };
  };

  it('将可管理的空间互斥地分为三类，保持 Agent 绑定列表不变', async () => {
    const { service, apiKeyRepo, spaceMemberRepo } = makeService();

    await expect(
      service.getSpaces({
        workspace,
        user: { ...user, role: UserRole.ADMIN },
        agentAccess: {
          apiKeyId: 'agent-key-1',
          credentialVersion: 1,
          agentUser: { id: 'agent-user-1' } as User,
          workspace,
          spaceIds: ['shared-1'],
        },
      }),
    ).resolves.toEqual({
      user: {
        manageableSpaces: [{ id: 'shared-1', name: '共享空间' }],
        manageablePrivateSpaces: [{ id: 'private-1', name: '自建私有空间' }],
        manageableUserSpaces: [{ id: 'personal-1', name: '默认用户空间' }],
      },
      agent: { boundSpaces },
    });
    expect(apiKeyRepo.findBindableSpaces).toHaveBeenCalledWith(
      workspace.id,
      true,
    );
    expect(spaceMemberRepo.findUserSpaceRolesForSpaces).not.toHaveBeenCalled();
  });

  it('普通成员仍只看到有管理员权限的空间，无对应空间时返回空数组', async () => {
    const { service, spaceMemberRepo } = makeService();
    spaceMemberRepo.findUserSpaceRolesForSpaces.mockResolvedValue([
      { spaceId: 'shared-1', role: SpaceRole.WRITER },
      { spaceId: 'personal-1', role: SpaceRole.ADMIN },
    ]);

    await expect(service.getSpaces({ workspace, user })).resolves.toEqual({
      user: {
        manageableSpaces: [],
        manageablePrivateSpaces: [],
        manageableUserSpaces: [{ id: 'personal-1', name: '默认用户空间' }],
      },
      agent: null,
    });
  });
});
