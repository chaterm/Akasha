import { EmbeddingModel, LanguageModel } from 'ai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { ResolvedAiModelConfig } from './ai-model-config.service';

export function createLanguageModelFromConfig(
  config: ResolvedAiModelConfig,
  name: string,
  options?: { think?: boolean; fetch?: typeof fetch },
): LanguageModel | undefined {
  const driver = config.driver?.trim().toLowerCase();
  const model = config.model?.trim();
  if (!driver || !model) return undefined;

  if (driver !== 'openai-compatible') return undefined;
  return createOpenAICompatible({
    name,
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
    ...(options?.fetch ? { fetch: options.fetch } : {}),
  })(model);
}

export function createEmbeddingModelFromConfig(
  config: ResolvedAiModelConfig,
  name: string,
  options?: { fetch?: typeof fetch },
): EmbeddingModel | undefined {
  const driver = config.driver?.trim().toLowerCase();
  const model = config.model?.trim();
  if (!driver || !model) return undefined;

  if (driver !== 'openai-compatible') return undefined;
  return createOpenAICompatible({
    name,
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
    ...(options?.fetch ? { fetch: options.fetch } : {}),
  }).embeddingModel(model);
}
