import { Injectable, Logger } from '@nestjs/common';
import { embed, generateText } from 'ai';
import { AiModelConfigFeature } from '../../../database/repos/llm-wiki/ai-model-config.repo';
import type { ResolvedAiModelConfig } from './ai-model-config.service';
import {
  createEmbeddingModelFromConfig,
  createLanguageModelFromConfig,
} from './ai-model-factory';
import { resolveModelCallOptions } from './ai-model-call-options';
import {
  allowedModelTestUrl,
  fetchModelForTest,
  INVALID_AI_MODEL_BASE_URL,
} from './ai-model-test-endpoint';

export type TestAiModelConfigInput = {
  provider: string;
  model: string;
  baseUrl?: string | null;
  apiKey?: string;
  parameters?: Record<string, unknown> | null;
};

export type TestAiModelConfigResult = {
  ok: boolean;
  code?: string;
  message?: string;
  latencyMs?: number;
};

const TEST_TIMEOUT_MS = 15_000;
const FACTORY_NAME = 'akashaConfigTest';

@Injectable()
export class AiModelConfigTestService {
  private readonly logger = new Logger(AiModelConfigTestService.name);

  async testConfig(
    feature: AiModelConfigFeature,
    input: TestAiModelConfigInput,
  ): Promise<TestAiModelConfigResult> {
    if (!input.baseUrl) return notConfigured();

    const endpoint = allowedModelTestUrl(input.baseUrl);
    if (!endpoint) {
      return {
        ok: false,
        code: 'invalid_base_url',
        message: INVALID_AI_MODEL_BASE_URL,
      };
    }

    const config: ResolvedAiModelConfig = {
      driver: input.provider,
      model: input.model,
      apiKey: input.apiKey?.trim() ? input.apiKey : undefined,
      baseUrl: endpoint.href,
      parameters: input.parameters ?? {},
      fromDatabase: false,
    };
    const signal = AbortSignal.timeout(TEST_TIMEOUT_MS);
    const startedAt = Date.now();

    try {
      if (feature === 'embedding') {
        const model = createEmbeddingModelFromConfig(config, FACTORY_NAME, {
          fetch: fetchModelForTest,
        });
        if (!model) return notConfigured();
        await embed({
          model,
          value: 'ping',
          abortSignal: signal,
          maxRetries: 0,
        });
      } else {
        const model = createLanguageModelFromConfig(config, FACTORY_NAME, {
          fetch: fetchModelForTest,
        });
        if (!model) return notConfigured();
        await generateText({
          model,
          prompt: 'ping',
          ...resolveModelCallOptions(config, {
            providerOptionsName: FACTORY_NAME,
          }),
          maxOutputTokens: 1,
          abortSignal: signal,
          maxRetries: 0,
        });
      }
      return { ok: true, latencyMs: Date.now() - startedAt };
    } catch (error) {
      const result = classifyTestError(error, signal);
      this.logger.warn(
        `Model config test failed for "${feature}": ${result.code}`,
      );
      return result;
    }
  }
}

function notConfigured(): TestAiModelConfigResult {
  return {
    ok: false,
    code: 'not_configured',
    message: 'Model configuration is incomplete.',
  };
}

function classifyTestError(
  error: unknown,
  signal: AbortSignal,
): TestAiModelConfigResult {
  if (signal.aborted) {
    return {
      ok: false,
      code: 'timeout',
      message: 'The provider did not respond within the time limit.',
    };
  }

  const status = providerStatus(error);
  if (status === 429) {
    return {
      ok: false,
      code: 'rate_limited',
      message: 'The provider rate limit was reached.',
    };
  }
  if (status === 401 || status === 403) {
    return {
      ok: false,
      code: 'auth_failed',
      message: 'The provider rejected the credentials.',
    };
  }
  return {
    ok: false,
    code: 'provider_error',
    message: 'The provider request failed.',
  };
}

function providerStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  for (const key of ['statusCode', 'status'] as const) {
    const value = (error as Record<string, unknown>)[key];
    if (typeof value === 'number') return value;
  }
  const response = (error as Record<string, unknown>).response;
  if (response && typeof response === 'object') {
    const status = (response as Record<string, unknown>).status;
    if (typeof status === 'number') return status;
  }
  return undefined;
}
