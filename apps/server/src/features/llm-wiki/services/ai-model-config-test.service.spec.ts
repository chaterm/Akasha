import { embed, generateText } from 'ai';
import { AiModelConfigTestService } from './ai-model-config-test.service';
import { fetchModelForTest } from './ai-model-test-endpoint';
import {
  createEmbeddingModelFromConfig,
  createLanguageModelFromConfig,
} from './ai-model-factory';

jest.mock('ai', () => ({
  embed: jest.fn(),
  generateText: jest.fn(),
}));

jest.mock('./ai-model-factory', () => ({
  createLanguageModelFromConfig: jest.fn(),
  createEmbeddingModelFromConfig: jest.fn(),
}));

describe('AiModelConfigTestService', () => {
  let service: AiModelConfigTestService;

  const input = {
    provider: 'openai-compatible',
    model: 'qwen-max',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: 'form-key',
  };

  beforeEach(() => {
    jest.resetAllMocks();
    service = new AiModelConfigTestService();
  });

  it('returns ok with latency for a successful text feature test', async () => {
    (createLanguageModelFromConfig as jest.Mock).mockReturnValue('lang-model');
    (generateText as jest.Mock).mockResolvedValue({ text: 'ok' });

    const result = await service.testConfig('answer', input);

    expect(result.ok).toBe(true);
    expect(typeof result.latencyMs).toBe('number');
    expect(generateText).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'lang-model',
        prompt: 'ping',
        providerOptions: {
          openaiCompatible: { reasoningEffort: 'none' },
        },
      }),
    );
    expect(createLanguageModelFromConfig).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: input.apiKey }),
      'akashaConfigTest',
      { fetch: fetchModelForTest },
    );
  });

  it('tests the embedding feature with the embed call', async () => {
    (createEmbeddingModelFromConfig as jest.Mock).mockReturnValue(
      'embed-model',
    );
    (embed as jest.Mock).mockResolvedValue({ embedding: [0.1] });

    const result = await service.testConfig('embedding', input);

    expect(result.ok).toBe(true);
    expect(embed).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'embed-model', value: 'ping' }),
    );
    expect(createEmbeddingModelFromConfig).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: input.apiKey }),
      'akashaConfigTest',
      { fetch: fetchModelForTest },
    );
  });

  it.each([undefined, '', '  '])(
    'uses no credentials when the test key is %p',
    async (apiKey) => {
      (createLanguageModelFromConfig as jest.Mock).mockReturnValue(
        'lang-model',
      );
      (generateText as jest.Mock).mockResolvedValue({ text: 'ok' });

      await service.testConfig('answer', { ...input, apiKey });

      expect(createLanguageModelFromConfig).toHaveBeenCalledWith(
        expect.objectContaining({ apiKey: undefined }),
        'akashaConfigTest',
        { fetch: fetchModelForTest },
      );
    },
  );

  it.each(['compiler', 'answer', 'image', 'embedding'] as const)(
    'rejects an unapproved URL before creating the %s model',
    async (feature) => {
      await expect(
        service.testConfig(feature, {
          ...input,
          baseUrl: 'https://models.example.org/v1',
        }),
      ).resolves.toMatchObject({ ok: false, code: 'invalid_base_url' });
      expect(createLanguageModelFromConfig).not.toHaveBeenCalled();
      expect(createEmbeddingModelFromConfig).not.toHaveBeenCalled();
    },
  );

  it('returns not_configured when the model cannot be built', async () => {
    (createLanguageModelFromConfig as jest.Mock).mockReturnValue(undefined);

    const result = await service.testConfig('answer', input);

    expect(result).toEqual(
      expect.objectContaining({ ok: false, code: 'not_configured' }),
    );
    expect(generateText).not.toHaveBeenCalled();
  });

  it('classifies a 429 as rate_limited', async () => {
    (createLanguageModelFromConfig as jest.Mock).mockReturnValue('lang-model');
    (generateText as jest.Mock).mockRejectedValue({ statusCode: 429 });

    const result = await service.testConfig('compiler', input);

    expect(result).toEqual(
      expect.objectContaining({ ok: false, code: 'rate_limited' }),
    );
  });

  it('classifies 401/403 as auth_failed', async () => {
    (createLanguageModelFromConfig as jest.Mock).mockReturnValue('lang-model');
    (generateText as jest.Mock).mockRejectedValue({ statusCode: 401 });

    const result = await service.testConfig('image', input);

    expect(result).toEqual(
      expect.objectContaining({ ok: false, code: 'auth_failed' }),
    );
  });

  it('classifies other errors as provider_error without exposing connection details', async () => {
    (createLanguageModelFromConfig as jest.Mock).mockReturnValue('lang-model');
    (generateText as jest.Mock).mockRejectedValue(
      new Error('ECONNREFUSED upstream'),
    );

    const result = await service.testConfig('answer', input);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('provider_error');
    expect(result.message).toBe('The provider request failed.');
  });
});
