import { HttpStatus, UnauthorizedException } from '@nestjs/common';
import { verify } from 'jsonwebtoken';
import type { JwtPayload } from 'jsonwebtoken';
import type { EnvironmentService } from '../../integrations/environment/environment.service';
import { ErrorCode, errorBody } from '../errors/error-codes';

export function legacyPersonalApiKeyError(
  token: string | undefined,
  environment:
    | Pick<EnvironmentService, 'getAppSecret' | 'getAppUrl'>
    | undefined,
): UnauthorizedException | undefined {
  if (!token?.includes('.') || !environment) return;

  let payload: JwtPayload | string;
  try {
    payload = verify(token, environment.getAppSecret(), {
      algorithms: ['HS256'],
      issuer: 'Akasha',
    });
  } catch {
    return;
  }

  if (
    typeof payload === 'string' ||
    payload.type !== 'api_key' ||
    typeof payload.apiKeyId !== 'string' ||
    typeof payload.sub !== 'string' ||
    typeof payload.workspaceId !== 'string' ||
    payload.credentialVersion !== undefined
  ) {
    return;
  }

  const migrationUrl = new URL(
    '/settings/account/api-keys',
    environment.getAppUrl(),
  ).href;
  return new UnauthorizedException({
    statusCode: HttpStatus.UNAUTHORIZED,
    ...errorBody(
      ErrorCode.PERSONAL_API_KEY_ROTATION_REQUIRED,
      `旧版个人 API Key 已停用且不可恢复。请登录 ${migrationUrl} 生成新的个人 API Key，并更新调用方的密钥配置后重试。`,
    ),
    migrationUrl,
  });
}
