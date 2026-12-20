export { streamChatCompletion, testProviderConnection } from './client';
export type { StreamChatOptions } from './client';
export {
  AUTO_FREE_MODEL_ID,
  AUTO_FREE_OPTION,
  CURATED_MODELS,
  FALLBACK_OPENROUTER_FREE_MODELS,
  OPENROUTER_MODELS_URL,
  fetchOpenRouterFreeModels,
  formatContextLength,
  getCachedModels,
  getModelShortLabel,
  getStaticModels,
  refreshProviderModels,
  resolveOpenRouterAutoCandidates,
} from './models';
export type { CachedModelsMap, CachedProviderModels, ModelOption } from './models';
export {
  ProviderHttpError,
  createSseLineParser,
  extractErrorMessage,
  isRetryableHttpStatus,
  postSseStream,
} from './sse';
export type { PostSseStreamOptions, SseLineParser, SseMessage } from './sse';
export {
  buildAnthropicRequest,
  buildGeminiRequest,
  buildOpenAiCompatRequest,
  getProviderAdapter,
  parseAnthropicSseEvent,
  parseGeminiSseEvent,
  parseOpenAiCompatSseEvent,
} from './adapters';
export type { ProviderAdapter } from './adapters';
export { PROVIDER_DEFAULTS } from './types';
export type {
  ChatMessageInput,
  ChatMessageRole,
  CompletedToolCall,
  ProviderConnectionTestResult,
  ProviderDefaults,
  ProviderId,
  ProviderRequestConfig,
  StreamEvent,
  StreamRequestSpec,
  StreamResult,
  TokenUsage,
  ToolCallDefinition,
  ToolCallDelta,
  ToolCallRecordLite,
} from './types';
