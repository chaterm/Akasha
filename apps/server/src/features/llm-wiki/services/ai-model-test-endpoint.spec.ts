import { lookup, type LookupAddress, type LookupAllOptions } from 'node:dns';
import * as tls from 'node:tls';
import { MockAgent } from 'undici';
import {
  allowedModelTestUrl,
  fetchModelForTest,
} from './ai-model-test-endpoint';
import { AiModelConfigTestService } from './ai-model-config-test.service';

jest.mock('node:dns', () => ({
  ...jest.requireActual('node:dns'),
  lookup: jest.fn(),
}));

const origin = 'https://api.openai.com';
const previousAllowedOrigins = process.env.AI_MODEL_ALLOWED_ORIGINS;

function mockDnsAnswers(addresses: LookupAddress[]) {
  jest
    .mocked<
      (
        hostname: string,
        options: LookupAllOptions,
        callback: (
          error: NodeJS.ErrnoException | null,
          records: LookupAddress[],
        ) => void,
      ) => void
    >(lookup)
    .mockImplementation((_host, _options, callback) =>
      callback(null, addresses),
    );
}

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  if (previousAllowedOrigins === undefined) {
    delete process.env.AI_MODEL_ALLOWED_ORIGINS;
  } else {
    process.env.AI_MODEL_ALLOWED_ORIGINS = previousAllowedOrigins;
  }
});

it('allows only exact approved HTTPS origins with a plain base URL path', () => {
  process.env.AI_MODEL_ALLOWED_ORIGINS =
    ' https://models.example.org:8443, https://127.0.0.1, https://[::1] ';
  expect(
    allowedModelTestUrl('https://MODELS.EXAMPLE.ORG:8443/v1')?.origin,
  ).toBe('https://models.example.org:8443');
  for (const url of [
    'https://models.example.org/v1',
    'https://models.example.org.other.example/v1',
    'https://api.openai.com.evil.example/v1',
    'http://api.openai.com/v1',
    'https://name:password@api.openai.com/v1',
    'https://api.openai.com/v1?query=value',
    'https://api.openai.com/v1#fragment',
    'https://127.0.0.1/v1',
    'https://[::1]/v1',
  ]) {
    expect(allowedModelTestUrl(url)).toBeUndefined();
  }
});

it.each([
  { address: '127.0.0.1', family: 4 },
  { address: '10.0.0.1', family: 4 },
  { address: '169.254.0.1', family: 4 },
  { address: '100.64.0.1', family: 4 },
  { address: '::1', family: 6 },
  { address: '::ffff:127.0.0.1', family: 6 },
  { address: 'fe80::1', family: 6 },
  { address: 'fd00::1', family: 6 },
])(
  'blocks $address in a mixed DNS answer on the socket lookup',
  async (privateAddress) => {
    mockDnsAnswers([{ address: '1.1.1.1', family: 4 }, privateAddress]);

    await expect(
      fetchModelForTest(`${origin}/v1/models`),
    ).rejects.toMatchObject({
      cause: { message: 'The provider resolved to a disallowed IP address.' },
    });
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith(
      'api.openai.com',
      { all: true },
      expect.any(Function),
    );
  },
);

describe('origins explicitly approved by the deployment', () => {
  const internalOrigin = 'https://models.example.org:8443';

  beforeEach(() => {
    process.env.AI_MODEL_ALLOWED_ORIGINS = internalOrigin;
  });

  it('passes private DNS answers to the socket with the original TLS hostname', async () => {
    const addresses = [
      { address: '10.0.0.1', family: 4 },
      { address: 'fd12::1', family: 6 },
    ];
    mockDnsAnswers(addresses);

    const actualConnect = tls.connect;
    const socketLookup = jest.fn();
    const stopBeforeConnect = new Error('Stopped after checking socket lookup');
    const connect = jest.spyOn(tls, 'connect').mockImplementation(((
      options: tls.ConnectionOptions,
    ) =>
      actualConnect({
        ...options,
        lookup: (hostname, lookupOptions, callback) => {
          options.lookup(hostname, lookupOptions, (error, result, family) => {
            socketLookup(error, result, family);
            callback(stopBeforeConnect, []);
          });
        },
      })) as typeof tls.connect);

    await expect(
      fetchModelForTest(`${internalOrigin}/v1/models`),
    ).rejects.toMatchObject({
      cause: stopBeforeConnect,
    });
    expect(socketLookup).toHaveBeenCalledWith(null, addresses, undefined);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(connect).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'models.example.org',
        servername: 'models.example.org',
        port: '8443',
        rejectUnauthorized: true,
      }),
    );
  });

  it('rejects a different port on the same hostname before DNS lookup', async () => {
    await expect(
      fetchModelForTest('https://models.example.org/v1/models'),
    ).rejects.toThrow(
      'The base URL must use an approved HTTPS provider origin.',
    );
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each([
    { address: '127.0.0.1', family: 4 },
    { address: '169.254.169.254', family: 4 },
    { address: '::1', family: 6 },
    { address: '::ffff:127.0.0.1', family: 6 },
    { address: 'fd00:ec2::254', family: 6 },
    { address: 'fd20:ce::254', family: 6 },
  ])('rejects the special-purpose address $address', async (address) => {
    mockDnsAnswers([address]);
    await expect(
      fetchModelForTest(`${internalOrigin}/v1/models`),
    ).rejects.toMatchObject({
      cause: { message: 'The provider resolved to a disallowed IP address.' },
    });
  });
});

describe('AI SDK requests through the guarded fetch', () => {
  let mockDispatcher: MockAgent;

  beforeEach(() => {
    mockDispatcher = new MockAgent();
    mockDispatcher.disableNetConnect();
    const actualFetch = globalThis.fetch;
    jest.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const requestOptions = { ...init, dispatcher: mockDispatcher };
      return actualFetch(input, requestOptions);
    });
  });

  afterEach(async () => {
    await mockDispatcher.close();
  });

  it('refuses redirects to another approved origin', async () => {
    mockDispatcher
      .get(origin)
      .intercept({ path: '/v1/models' })
      .reply(307, '', {
        headers: { location: 'https://dashscope.aliyuncs.com/v1/models' },
      });
    const redirectedRequest = mockDispatcher.get(
      'https://dashscope.aliyuncs.com',
    );
    redirectedRequest.intercept({ path: '/v1/models' }).reply(200, {});
    await expect(fetchModelForTest(`${origin}/v1/models`)).rejects.toThrow();
    expect(mockDispatcher.pendingInterceptors()).toHaveLength(1);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      `${origin}/v1/models`,
      expect.objectContaining({ redirect: 'error' }),
    );
  });

  it.each([
    { feature: 'answer', path: '/v1/chat/completions', apiKey: undefined },
    { feature: 'embedding', path: '/v1/embeddings', apiKey: 'test-key' },
  ] as const)(
    'uses the form credentials for $feature',
    async ({ feature, path, apiKey }) => {
      const headersSeen = jest.fn();
      mockDispatcher
        .get(origin)
        .intercept({ path, method: 'POST' })
        .reply(({ headers }) => {
          headersSeen(headers);
          return {
            statusCode: 401,
            data: { error: { message: 'sensitive upstream detail' } },
          };
        });

      await expect(
        new AiModelConfigTestService().testConfig(feature, {
          provider: 'openai-compatible',
          model: 'test-model',
          baseUrl: `${origin}/v1`,
          apiKey,
        }),
      ).resolves.toEqual({
        ok: false,
        code: 'auth_failed',
        message: 'The provider rejected the credentials.',
      });

      expect(headersSeen).toHaveBeenCalledTimes(1);
      const headers = new Headers(headersSeen.mock.calls[0][0]);
      expect(headers.get('authorization')).toBe(
        apiKey ? `Bearer ${apiKey}` : null,
      );
      mockDispatcher.assertNoPendingInterceptors();
    },
  );
});
