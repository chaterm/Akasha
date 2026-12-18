import { Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { UserRepo } from '@akasha/db/repos/user/user.repo';
import { User, Workspace } from '@akasha/db/types/entity.types';
import {
  extractBearerTokenFromHeader,
  isUserDisabled,
} from '../../common/helpers';
import { FastifyRequest } from 'fastify';
import { EnvironmentService } from '../../integrations/environment/environment.service';
import { ModuleRef } from '@nestjs/core';
import { ApiKeyService } from '../../features/api-key/api-key.service';
import { legacyPersonalApiKeyError } from '../../common/auth/legacy-personal-api-key';

export type McpAuthContext = {
  user: User;
  workspace: Workspace;
};

@Injectable()
export class McpAuthService {
  constructor(
    private readonly apiKeyService: ApiKeyService,
    private readonly userRepo: UserRepo,
    @Optional() private readonly environmentService?: EnvironmentService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  async authenticate(request: FastifyRequest): Promise<McpAuthContext> {
    const publicKeyHeader = request.headers['x-akasha-public-key'];
    const publicKey = Array.isArray(publicKeyHeader)
      ? publicKeyHeader[0]
      : publicKeyHeader;
    if (typeof publicKey === 'string' && publicKey.trim()) {
      throw new UnauthorizedException(
        'Agent API keys cannot be used for MCP; use a personal API key',
      );
    }

    const tokenHeader = request.headers['x-token'];
    const ssoToken = Array.isArray(tokenHeader) ? tokenHeader[0] : tokenHeader;
    if (typeof ssoToken === 'string' && ssoToken.trim()) {
      return this.authenticateSso(request, ssoToken.trim());
    }

    const token = extractBearerTokenFromHeader(request);
    if (!token) {
      throw new UnauthorizedException('Missing bearer token');
    }

    const legacyError = legacyPersonalApiKeyError(
      token,
      this.environmentService,
    );
    if (legacyError) throw legacyError;

    return this.apiKeyService.validatePersonalApiKey(
      token,
      (request.raw as any)?.workspaceId,
    );
  }

  private async authenticateSso(
    request: FastifyRequest,
    token: string,
  ): Promise<McpAuthContext> {
    const workspace =
      (request.raw as any)?.workspace ?? (request as any).workspace;
    const ssoApi = this.environmentService?.getHoidcSsoApi();
    const platformId = this.environmentService?.getHoidcPlatformId();
    if (!workspace?.id || !ssoApi || !platformId) {
      throw new UnauthorizedException('SSO authentication is not configured');
    }

    let hoidcService: any;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { HoidcService } = require('../../ee/sso/hoidc.service');
      hoidcService = this.moduleRef?.get(HoidcService, { strict: false });
    } catch {
      throw new UnauthorizedException('SSO authentication is unavailable');
    }
    if (!hoidcService) {
      throw new UnauthorizedException('SSO authentication is unavailable');
    }

    const info = await hoidcService.verifyToken(
      {
        ssoApi,
        platformId,
        workspaceId: workspace.id,
        allowSignup: false,
      },
      token,
    );
    const user = await this.userRepo.findByEmail(info.email, workspace.id);
    if (!user || isUserDisabled(user)) {
      throw new UnauthorizedException(
        'SSO user is not a member of this workspace',
      );
    }
    return { user, workspace };
  }
}
