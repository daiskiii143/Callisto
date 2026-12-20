import type {
  ChatMessageInput,
  StreamEvent,
  ToolCallDefinition,
} from '@/providers';
import type {
  CheckpointRecord,
  MessageRecord,
  ToolRiskLevel,
} from '@/storage';

export type PlanItemStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'failed'
  | 'skipped';

export interface PlanItem {
  id: string;
  title: string;
  status: PlanItemStatus;
}

export interface DesignPaletteToken {
  name: string;
  hex: string;
}

export interface DesignSpec {
  id: string;
  title: string;
  aestheticDirection: string;
  typographyPairing: string;
  paletteTokens: DesignPaletteToken[];
  layoutRhythm: string;
  coreSections: string[];
  antiSlopConstraints: string[];
  status: 'proposed' | 'approved' | 'skipped';
}

export interface ToolExecutionContext {
  threadId: string;
  projectId: string | null;
  stepIndex: number;
  signal?: AbortSignal;
}

export interface ToolExecutionResult {
  ok: boolean;
  content: string;
  data?: unknown;
}

export interface RegisteredTool {
  definition: ToolCallDefinition;
  riskLevel: ToolRiskLevel;
  requiresApproval?: boolean;
  execute: (
    args: Record<string, unknown>,
    context: ToolExecutionContext,
  ) => Promise<ToolExecutionResult>;
}

export interface ToolExecutor {
  registerTool: (tool: RegisteredTool) => void;
  unregisterTool: (name: string) => void;
  hasTool: (name: string) => boolean;
  listTools: () => RegisteredTool[];
  getToolDefinitions: () => ToolCallDefinition[];
  executeTool: (
    name: string,
    rawArgs: string | Record<string, unknown>,
    context: ToolExecutionContext,
  ) => Promise<ToolExecutionResult>;
}

export interface PendingToolApproval {
  toolCallId: string;
  messageId: string;
  threadId: string;
  toolName: string;
  riskLevel: ToolRiskLevel;
  args: Record<string, unknown>;
  argsJson: string;
}

export type ApprovalDecision = 'approve' | 'reject';

export type AgentTurnPhase =
  | 'planning'
  | 'spec_gate'
  | 'reasoning'
  | 'waiting_approval'
  | 'executing_tool'
  | 'completed'
  | 'failed';

export type AgentToolLifecycleEvent =
  | { type: 'tool_start'; toolCallId: string; toolName: string; riskLevel: ToolRiskLevel; argsJson: string }
  | { type: 'tool_approval'; toolCallId: string; toolName: string; riskLevel: ToolRiskLevel }
  | { type: 'tool_rejected'; toolCallId: string; toolName: string }
  | { type: 'tool_finish'; toolCallId: string; toolName: string; ok: boolean; content: string };

export interface AgentTurnOptions {
  threadId: string;
  projectId?: string | null;
  userPrompt: string;
  /** Existing thread conversation history (raw SQLite rows are never mutated). */
  history: MessageRecord[];
  activeDesignSpec?: DesignSpec | null;
  repoMapSummary?: string;
  maxSteps?: number;
  maxContextTokens?: number;
  signal?: AbortSignal;
  toolRegistry?: ToolExecutor;
  onStreamEvent?: (event: StreamEvent) => void;
  onToolEvent?: (event: AgentToolLifecycleEvent) => void;
  onMessagePersisted?: (message: MessageRecord) => void;
  onPlanUpdate?: (plan: PlanItem[]) => void;
  onCheckpoint?: (checkpoint: CheckpointRecord) => void;
  onApprovalRequired?: (
    approval: PendingToolApproval,
  ) => Promise<ApprovalDecision | null>;
}

export interface AgentTurnResult {
  status: 'completed' | 'waiting_approval' | 'aborted' | 'failed';
  finalContent: string;
  stepsUsed: number;
  messagesCreated: MessageRecord[];
  checkpoint: CheckpointRecord | null;
  plan: PlanItem[];
  pendingApproval?: PendingToolApproval;
  lastError?: string;
}

export interface ContextCompressionResult {
  messages: ChatMessageInput[];
  summaryText: string | null;
  estimatedTokens: number;
  compressedCount: number;
  wasCompressed: boolean;
}
