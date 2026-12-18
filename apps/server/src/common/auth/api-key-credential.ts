import { createHash, randomBytes } from 'node:crypto';

const API_KEY_PREFIX = 'ak_';
const API_KEY_LENGTH = 43;

export function isApiKeyCredential(token: string | undefined): token is string {
  return (
    typeof token === 'string' &&
    token.length === API_KEY_PREFIX.length + API_KEY_LENGTH &&
    /^ak_[A-Za-z0-9_-]+$/.test(token)
  );
}

export function generateApiKeyCredential(): string {
  return API_KEY_PREFIX + randomBytes(32).toString('base64url');
}

export function hashApiKeyCredential(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
