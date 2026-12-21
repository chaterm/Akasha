import { lookup } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { Agent } from 'undici';

const defaultOrigins = new Set([
  'https://api.openai.com',
  'https://dashscope.aliyuncs.com',
  'https://dashscope-intl.aliyuncs.com',
  'https://dashscope-us.aliyuncs.com',
  'https://cn-hongkong.dashscope.aliyuncs.com',
]);

export const INVALID_AI_MODEL_BASE_URL =
  'The base URL must use an approved HTTPS provider origin.';

export function allowedModelTestUrl(
  value: string | null | undefined,
): URL | undefined {
  if (!value) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }

  if (
    url.protocol !== 'https:' ||
    !url.hostname.includes('.') ||
    isIP(url.hostname) ||
    url.username ||
    url.password ||
    url.href.includes('?') ||
    url.href.includes('#')
  ) {
    return undefined;
  }

  if (
    defaultOrigins.has(url.origin) ||
    isDeploymentApprovedOrigin(url.origin)
  ) {
    return url;
  }
}

function isDeploymentApprovedOrigin(origin: string): boolean {
  return (
    process.env.AI_MODEL_ALLOWED_ORIGINS?.split(',').some(
      (entry) => entry.trim().toLowerCase().replace(/\/$/, '') === origin,
    ) ?? false
  );
}

const privateAddresses = new BlockList();
privateAddresses.addSubnet('10.0.0.0', 8, 'ipv4');
privateAddresses.addSubnet('172.16.0.0', 12, 'ipv4');
privateAddresses.addSubnet('192.168.0.0', 16, 'ipv4');
privateAddresses.addSubnet('fc00::', 7, 'ipv6');

// IANA special-purpose ranges, plus multicast, reserved and metadata addresses.
const disallowedAddresses = new BlockList();
disallowedAddresses.addSubnet('0.0.0.0', 8, 'ipv4');
disallowedAddresses.addSubnet('100.64.0.0', 10, 'ipv4');
disallowedAddresses.addSubnet('127.0.0.0', 8, 'ipv4');
disallowedAddresses.addSubnet('169.254.0.0', 16, 'ipv4');
disallowedAddresses.addSubnet('192.0.0.0', 24, 'ipv4');
disallowedAddresses.addSubnet('192.0.2.0', 24, 'ipv4');
disallowedAddresses.addSubnet('192.31.196.0', 24, 'ipv4');
disallowedAddresses.addSubnet('192.52.193.0', 24, 'ipv4');
disallowedAddresses.addSubnet('192.88.99.0', 24, 'ipv4');
disallowedAddresses.addSubnet('192.175.48.0', 24, 'ipv4');
disallowedAddresses.addSubnet('198.18.0.0', 15, 'ipv4');
disallowedAddresses.addSubnet('198.51.100.0', 24, 'ipv4');
disallowedAddresses.addSubnet('203.0.113.0', 24, 'ipv4');
disallowedAddresses.addSubnet('224.0.0.0', 3, 'ipv4');
disallowedAddresses.addSubnet('2001::', 23, 'ipv6');
disallowedAddresses.addSubnet('2001:db8::', 32, 'ipv6');
disallowedAddresses.addSubnet('2002::', 16, 'ipv6');
disallowedAddresses.addSubnet('2620:4f:8000::', 48, 'ipv6');
disallowedAddresses.addSubnet('3fff::', 20, 'ipv6');
disallowedAddresses.addAddress('fd00:ec2::254', 'ipv6');
disallowedAddresses.addAddress('fd20:ce::254', 'ipv6');

const globalUnicastV6 = new BlockList();
globalUnicastV6.addSubnet('2000::', 3, 'ipv6');

function isAllowedAddress(address: string, allowPrivate: boolean): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  const type = family === 4 ? 'ipv4' : 'ipv6';
  if (disallowedAddresses.check(address, type)) return false;
  if (privateAddresses.check(address, type)) return allowPrivate;
  return family === 4 || globalUnicastV6.check(address, 'ipv6');
}

// This lookup supplies the addresses to the socket itself. TLS still uses the
// original hostname and there is no second lookup between validation and connect.
function createModelDispatcher(allowPrivate: boolean): Agent {
  const lookupProviderAddresses: LookupFunction = (
    hostname,
    options,
    callback,
  ) => {
    lookup(hostname, { all: true }, (error, addresses) => {
      if (error) return callback(error, []);
      if (
        !addresses.length ||
        addresses.some(
          ({ address }) => !isAllowedAddress(address, allowPrivate),
        )
      ) {
        return callback(
          new Error('The provider resolved to a disallowed IP address.'),
          [],
        );
      }

      const candidates = options.family
        ? addresses.filter(({ family }) => family === options.family)
        : addresses;
      if (!candidates.length) {
        return callback(
          new Error('No provider address matches the requested IP family.'),
          [],
        );
      }

      if (options.all) return callback(null, candidates);
      const { address, family } = candidates[0];
      callback(null, address, family);
    });
  };

  return new Agent({
    autoSelectFamily: true,
    connect: { lookup: lookupProviderAddresses, rejectUnauthorized: true },
  });
}

const publicDispatcher = createModelDispatcher(false);
const deploymentDispatcher = createModelDispatcher(true);

export const fetchModelForTest: typeof fetch = async (input, init) => {
  const target = input instanceof Request ? input.url : input.toString();
  const endpoint = allowedModelTestUrl(target);
  if (!endpoint) throw new Error(INVALID_AI_MODEL_BASE_URL);

  const dispatcher = isDeploymentApprovedOrigin(endpoint.origin)
    ? deploymentDispatcher
    : publicDispatcher;

  const options = { ...init, dispatcher, redirect: 'error' as const };
  return fetch(input, options);
};
