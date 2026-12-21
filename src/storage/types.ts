export const PROVIDER_IDS = [
  'openrouter',
  'gemini',
  'groq',
  'openai',
  'anthropic',
  'custom',
] as const;

export type ProviderId = (typeof PROVIDER_IDS)[number];

export const SECRET_SLOTS = [...PROVIDER_IDS, 'github_pat'] as const;

export type SecretSlot = (typeof SECRET_SLOTS)[number];

export interface VaultSlotMeta {
  slot: SecretSlot;
  label: string;
  placeholder: string;
  description: string;
  kind: 'provider' | 'integration';
}

export const VAULT_SLOT_META: readonly VaultSlotMeta[] = [
  {
    slot: 'openrouter',
    label: 'OpenRouter',
    placeholder: 'sk-or-v1-...',
    description: 'Multi-model gateway',
    kind: 'provider',
  },
  {
    slot: 'gemini',
    label: 'Gemini',
    placeholder: 'AIza...',
    description: 'Google AI Studio API key',
    kind: 'provider',
  },
  {
    slot: 'groq',
    label: 'Groq',
    placeholder: 'gsk_...',
    description: 'Fast LPU inference',
    kind: 'provider',
  },
  {
    slot: 'openai',
    label: 'OpenAI',
    placeholder: 'sk-...',
    description: 'OpenAI platform key',
    kind: 'provider',
  },
  {
    slot: 'anthropic',
    label: 'Anthropic',
    placeholder: 'sk-ant-...',
    description: 'Claude API key',
    kind: 'provider',
  },
  {
    slot: 'custom',
    label: 'Custom',
    placeholder: 'Bearer API key',
    description: 'OpenAI-compatible endpoint',
    kind: 'provider',
  },
  {
    slot: 'github_pat',
    label: 'GitHub PAT',
    placeholder: 'ghp_... or github_pat_...',
    description: 'Repository & Actions token',
    kind: 'integration',
  },
] as const;

export interface VaultSlotStatus {
  slot: SecretSlot;
  hasKey: boolean;
  maskedPreview: string | null;
}

export type AppSettingKey =
  | 'customBaseUrl'
  | 'activeProvider'
  | 'activeModel'
  | 'fallbackProvider'
  | 'fallbackModel'
  | 'defaultAgentRules'
  | 'mcpServers'
  | 'cachedModels'
  | 'noCiProjects';

export interface ModelRoutingConfig {
  activeProvider: ProviderId;
  activeModel: string;
  fallbackProvider: ProviderId | null;
  fallbackModel: string;
  customBaseUrl: string;
}

export const DEFAULT_MODEL_ROUTING: ModelRoutingConfig = {
  activeProvider: 'openrouter',
  activeModel: 'auto:free',
  fallbackProvider: null,
  fallbackModel: '',
  customBaseUrl: '',
};

export interface ProjectRecord {
  id: string;
  name: string;
  repoFullName: string | null;
  defaultBranch: string;
  agentRules: string;
  previewUrl: string | null;
  commitStraightToMain: boolean;
  repoIsPrivate: boolean;
  activePrNumber: number | null;
  activePrUrl: string | null;
  activePrBranch: string | null;
  activePrTitle: string | null;
  activePrSha: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface CreateProjectInput {
  id?: string;
  name: string;
  repoFullName?: string | null;
  defaultBranch?: string;
  agentRules?: string;
  previewUrl?: string | null;
  commitStraightToMain?: boolean;
  repoIsPrivate?: boolean;
  activePrNumber?: number | null;
  activePrUrl?: string | null;
  activePrBranch?: string | null;
  activePrTitle?: string | null;
  activePrSha?: string | null;
}

export interface UpdateProjectInput {
  name?: string;
  repoFullName?: string | null;
  defaultBranch?: string;
  agentRules?: string;
  previewUrl?: string | null;
  commitStraightToMain?: boolean;
  repoIsPrivate?: boolean;
  activePrNumber?: number | null;
  activePrUrl?: string | null;
  activePrBranch?: string | null;
  activePrTitle?: string | null;
  activePrSha?: string | null;
}

export interface ThreadRecord {
  id: string;
  projectId: string | null;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export interface CreateThreadInput {
  id?: string;
  projectId?: string | null;
  title: string;
}

export type MessageRole = 'user' | 'assistant' | 'system' | 'tool';

export interface MessageRecord {
  id: string;
  threadId: string;
  role: MessageRole;
  content: string;
  toolCallsJson: string | null;
  toolCallId: string | null;
  toolName: string | null;
  model: string | null;
  provider: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number | null;
  estCostUsd: number | null;
  createdAt: number;
}

export interface CreateMessageInput {
  id?: string;
  threadId: string;
  role: MessageRole;
  content: string;
  toolCallsJson?: string | null;
  toolCallId?: string | null;
  toolName?: string | null;
  model?: string | null;
  provider?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  latencyMs?: number | null;
  estCostUsd?: number | null;
}

export type ToolRiskLevel = 'read' | 'write' | 'destructive';

export type ToolCallStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'completed'
  | 'failed';

export interface ToolCallRecord {
  id: string;
  messageId: string;
  threadId: string;
  toolName: string;
  riskLevel: ToolRiskLevel;
  argsJson: string;
  resultJson: string | null;
  status: ToolCallStatus;
  createdAt: number;
  updatedAt: number;
}

export interface CreateToolCallInput {
  id?: string;
  messageId: string;
  threadId: string;
  toolName: string;
  riskLevel: ToolRiskLevel;
  argsJson: string;
  resultJson?: string | null;
  status?: ToolCallStatus;
}

export type CheckpointStatus =
  | 'running'
  | 'waiting_approval'
  | 'waiting_ci'
  | 'completed'
  | 'failed';

export interface CheckpointRecord {
  id: string;
  threadId: string;
  phase: string;
  stepIndex: number;
  stateJson: string;
  externalRunId: string | null;
  status: CheckpointStatus;
  updatedAt: number;
}

export interface UpsertCheckpointInput {
  id?: string;
  threadId: string;
  phase: string;
  stepIndex: number;
  stateJson: string;
  externalRunId?: string | null;
  status: CheckpointStatus;
}
