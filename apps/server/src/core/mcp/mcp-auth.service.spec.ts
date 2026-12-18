import { UnauthorizedException } from '@nestjs/common';
import { McpAuthService } from './mcp-auth.service';
import { generateApiKeyCredential } from '../../common/auth/api-key-credential';

describe('McpAuthService', () => {
  const apiKeyService = { validatePersonalApiKey: jest.fn() };
  const service = new McpAuthService(apiKeyService as any, {} as any);

  beforeEach(() => jest.resetAllMocks());

  it('rejects requests without a bearer token', async () => {
    await expect(
      service.authenticate({ headers: {}, raw: {} } as any),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('uses the shared personal credential validation in the routed workspace', async () => {
    const workspace = { id: 'workspace-1' };
    const user = { id: 'user-1', workspaceId: workspace.id };
    const token = generateApiKeyCredential();
    apiKeyService.validatePersonalApiKey.mockResolvedValue({ user, workspace });

    await expect(
      service.authenticate({
        headers: { authorization: `Bearer ${token}` },
        raw: { workspaceId: workspace.id },
      } as any),
    ).resolves.toEqual({ user, workspace });
    expect(apiKeyService.validatePersonalApiKey).toHaveBeenCalledWith(
      token,
      workspace.id,
    );
  });

  it('rejects the Agent scope header before authenticating', async () => {
    await expect(
      service.authenticate({
        headers: { 'x-akasha-public-key': generateApiKeyCredential() },
      } as any),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(apiKeyService.validatePersonalApiKey).not.toHaveBeenCalled();
  });
});
