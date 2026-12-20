import {
  streamChatCompletion,
  type ChatMessageInput,
  type StreamEvent,
  type ToolCallDefinition,
  type ToolCallRecordLite,
} from '@/providers';
import {
  checkpointsRepo,
  createLocalId,
  messagesRepo,
  type CheckpointRecord,
  type MessageRecord,
} from '@/storage';

import { compressContextMessages } from './context';
import { toChatHistory } from './history';
import { buildSystemPrompt, loadActiveAgentRules } from './rules';

export { toChatHistory };
import { parseAndRepairToolArgs } from './schemaRepair';
import type {
  AgentTurnOptions,
  AgentTurnPhase,
  AgentTurnResult,
  ApprovalDecision,
  PendingToolApproval,
  PlanItem,
  RegisteredTool,
  ToolExecutionContext,
  ToolExecutionResult,
  ToolExecutor,
} from './types';

const DEFAULT_MAX_STEPS = 8;
const MAX_ALLOWED_STEPS = 20;

/**
 * Creates a clean tool registry that Steps 5 (GitHub/patcher) and 6 (MCP)
 * register tools into without modifying the core ReAct harness.
 */
export function createToolRegistry(): ToolExecutor {
  const tools = new Map<string, RegisteredTool>();

  return {
    registerTool(tool: RegisteredTool) {
      const name = tool.definition.name.trim();
      if (!name) {
        throw new Error('Tool definition name cannot be empty.');
      }
      tools.set(name, tool);
    },

    unregisterTool(name: string) {
      tools.delete(name);
    },

    hasTool(name: string) {
      return tools.has(name);
    },

    listTools() {
      return Array.from(tools.values());
    },

    getToolDefinitions(): ToolCallDefinition[] {
      return Array.from(tools.values()).map((entry) => entry.definition);
    },

    async executeTool(
      name: string,
      rawArgs: string | Record<string, unknown>,
      context: ToolExecutionContext,
    ): Promise<ToolExecutionResult> {
      const registered = tools.get(name);
      if (!registered) {
        return {
          ok: false,
          content: `Unknown tool "${name}".`,
        };
      }

      const repair = await parseAndRepairToolArgs(
        rawArgs,
        registered.definition.parameters,
        { allowModelRepair: false, signal: context.signal },
      );

      if (!repair.ok) {
        return {
          ok: false,
          content: `Invalid arguments for "${name}": ${repair.errors.join('; ')}`,
        };
      }

      try {
        return await registered.execute(repair.args, context);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Tool execution failed.';
        return {
          ok: false,
          content: `Tool "${name}" failed: ${message}`,
        };
      }
    },
  };
}

function requiresUserApproval(tool: RegisteredTool | undefined): boolean {
  if (!tool) {
    return false;
  }
  if (typeof tool.requiresApproval === 'boolean') {
    return tool.requiresApproval;
  }
  return tool.riskLevel === 'write' || tool.riskLevel === 'destructive';
}

async function saveCheckpoint(
  id: string,
  threadId: string,
  phase: AgentTurnPhase,
  stepIndex: number,
  status: CheckpointRecord['status'],
  statePayload: Record<string, unknown>,
  onCheckpoint?: (ckpt: CheckpointRecord) => void,
): Promise<CheckpointRecord> {
  const ckpt = await checkpointsRepo.upsertCheckpoint({
    id,
    threadId,
    phase,
    stepIndex,
    status,
    stateJson: JSON.stringify(statePayload),
  });
  onCheckpoint?.(ckpt);
  return ckpt;
}

/**
 * Runs a single bounded ReAct agent turn with:
 * - active `AGENT.md` + approved `DesignSpec` system prompt assembly
 * - non-mutating sliding context compression
 * - durable SQLite checkpointing on every phase transition
 * - strict `maxSteps` loop guard (default 8)
 * - explicit approval gating for `write` / `destructive` tool calls
 */
export async function runAgentTurn(
  options: AgentTurnOptions,
): Promise<AgentTurnResult> {
  const maxSteps = Math.max(
    1,
    Math.min(options.maxSteps ?? DEFAULT_MAX_STEPS, MAX_ALLOWED_STEPS),
  );
  const registry = options.toolRegistry;
  const projectId = options.projectId ?? null;
  const checkpointId = createLocalId('ckpt');
  const messagesCreated: MessageRecord[] = [];

  const plan: PlanItem[] = [
    { id: 'context', title: 'Prepare rules & context', status: 'in_progress' },
    { id: 'reason', title: 'Execute agent reasoning', status: 'pending' },
    { id: 'finalize', title: 'Persist output & checkpoint', status: 'pending' },
  ];
  const emitPlan = () => options.onPlanUpdate?.(plan.map((item) => ({ ...item })));
  emitPlan();

  let checkpoint: CheckpointRecord | null = null;
  let finalContent = '';
  let inFlightPartialContent = '';
  let stepsUsed = 0;
  let pendingToolCallsForStep: ToolCallRecordLite[] = [];
  const answeredToolCallIds = new Set<string>();

  const INTERRUPTED_TOOL_CONTENT = 'Interrupted before this tool ran.';

  const flushUnansweredToolCalls = async () => {
    if (pendingToolCallsForStep.length === 0) {
      return;
    }
    const unanswered = pendingToolCallsForStep.filter(
      (tc) => tc.id && !answeredToolCallIds.has(tc.id),
    );
    pendingToolCallsForStep = [];
    for (const tc of unanswered) {
      answeredToolCallIds.add(tc.id);
      try {
        const syntheticMsg = await messagesRepo.addMessage({
          threadId: options.threadId,
          role: 'tool',
          content: INTERRUPTED_TOOL_CONTENT,
          toolCallId: tc.id,
          toolName: tc.name,
        });
        messagesCreated.push(syntheticMsg);
        options.onMessagePersisted?.(syntheticMsg);
      } catch {
        // Best-effort persistence for interrupted tool rows.
      }
    }
  };

  try {
    const agentRules = await loadActiveAgentRules(projectId);
    const systemPrompt = buildSystemPrompt({
      agentRules,
      repoMapSummary: options.repoMapSummary,
      activeDesignSpec: options.activeDesignSpec,
    });

    const userMsg = await messagesRepo.addMessage({
      threadId: options.threadId,
      role: 'user',
      content: options.userPrompt,
    });
    messagesCreated.push(userMsg);
    options.onMessagePersisted?.(userMsg);

    const workingHistory: ChatMessageInput[] = [
      ...toChatHistory(options.history),
      { role: 'user', content: options.userPrompt },
    ];

    if (plan[0]) plan[0].status = 'completed';
    if (plan[1]) plan[1].status = 'in_progress';
    emitPlan();

    checkpoint = await saveCheckpoint(
      checkpointId,
      options.threadId,
      'reasoning',
      0,
      'running',
      { plan, compressedFrom: options.history.length },
      options.onCheckpoint,
    );

    const toolDefinitions = registry ? registry.getToolDefinitions() : [];

    for (let step = 0; step < maxSteps; step += 1) {
      if (options.signal?.aborted) {
        await flushUnansweredToolCalls();
        if (plan[1]) plan[1].status = 'failed';
        emitPlan();
        checkpoint = await saveCheckpoint(
          checkpointId,
          options.threadId,
          'failed',
          step,
          'failed',
          { plan, reason: 'aborted' },
          options.onCheckpoint,
        );
        return {
          status: 'aborted',
          finalContent,
          stepsUsed,
          messagesCreated,
          checkpoint,
          plan,
        };
      }

      stepsUsed = step + 1;
      const compressed = compressContextMessages({
        messages: workingHistory,
        systemPrompt,
        maxContextTokens: options.maxContextTokens,
      });

      inFlightPartialContent = '';
      const streamResult = await streamChatCompletion({
        systemPrompt,
        messages: compressed.messages,
        tools: toolDefinitions.length > 0 ? toolDefinitions : undefined,
        signal: options.signal,
        onEvent(event: StreamEvent) {
          if (event.type === 'token') {
            inFlightPartialContent += event.delta;
          }
          options.onStreamEvent?.(event);
        },
      });

      inFlightPartialContent = '';
      finalContent = streamResult.content;

      const hasToolCalls =
        !streamResult.aborted && streamResult.toolCalls.length > 0;
      const shouldPersistAssistant =
        streamResult.content.trim().length > 0 || hasToolCalls;

      let assistantMsg: MessageRecord | null = null;
      if (shouldPersistAssistant) {
        assistantMsg = await messagesRepo.addMessage({
          threadId: options.threadId,
          role: 'assistant',
          content: streamResult.content,
          toolCallsJson: hasToolCalls
            ? JSON.stringify(streamResult.toolCalls)
            : null,
          model: streamResult.model,
          provider: streamResult.provider,
          inputTokens: streamResult.usage.inputTokens ?? null,
          outputTokens: streamResult.usage.outputTokens ?? null,
          latencyMs: streamResult.latencyMs,
          estCostUsd: streamResult.usage.estCostUsd ?? null,
        });
        messagesCreated.push(assistantMsg);
        options.onMessagePersisted?.(assistantMsg);

        if (hasToolCalls) {
          pendingToolCallsForStep = [...streamResult.toolCalls];
        }

        workingHistory.push({
          role: 'assistant',
          content: streamResult.content,
          ...(hasToolCalls ? { toolCalls: streamResult.toolCalls } : {}),
        });
      }

      if (streamResult.aborted) {
        if (plan[1]) plan[1].status = 'failed';
        emitPlan();
        checkpoint = await saveCheckpoint(
          checkpointId,
          options.threadId,
          'failed',
          stepsUsed,
          'failed',
          { plan, reason: 'aborted' },
          options.onCheckpoint,
        );
        return {
          status: 'aborted',
          finalContent,
          stepsUsed,
          messagesCreated,
          checkpoint,
          plan,
        };
      }

      if (streamResult.toolCalls.length === 0 || !registry) {
        if (plan[1]) plan[1].status = 'completed';
        if (plan[2]) plan[2].status = 'completed';
        emitPlan();

        checkpoint = await saveCheckpoint(
          checkpointId,
          options.threadId,
          'completed',
          stepsUsed,
          'completed',
          { plan, stepsUsed, usedFallback: streamResult.usedFallback },
          options.onCheckpoint,
        );

        return {
          status: 'completed',
          finalContent,
          stepsUsed,
          messagesCreated,
          checkpoint,
          plan,
        };
      }

      for (const tc of streamResult.toolCalls) {
        if (options.signal?.aborted) {
          await flushUnansweredToolCalls();
          if (plan[1]) plan[1].status = 'failed';
          emitPlan();
          checkpoint = await saveCheckpoint(
            checkpointId,
            options.threadId,
            'failed',
            stepsUsed,
            'failed',
            { plan, reason: 'aborted' },
            options.onCheckpoint,
          );
          return {
            status: 'aborted',
            finalContent,
            stepsUsed,
            messagesCreated,
            checkpoint,
            plan,
          };
        }
        if (!assistantMsg) {
          break;
        }
        const registered = registry
          .listTools()
          .find((entry) => entry.definition.name === tc.name);
        const riskLevel = registered?.riskLevel ?? 'read';

        const repairedArgs = registered
          ? await parseAndRepairToolArgs(
              tc.arguments,
              registered.definition.parameters,
              { allowModelRepair: true, signal: options.signal },
            )
          : {
              ok: false,
              args: {},
              rawRepaired: tc.arguments,
              repaired: false,
              usedModelRepair: false,
              errors: [`Tool "${tc.name}" is not registered.`],
            };

        const persistedCall = await messagesRepo.addToolCall({
          messageId: assistantMsg.id,
          threadId: options.threadId,
          toolName: tc.name,
          riskLevel,
          argsJson: repairedArgs.rawRepaired,
          status: 'pending',
        });

        if (requiresUserApproval(registered)) {
          const pendingApproval: PendingToolApproval = {
            toolCallId: persistedCall.id,
            messageId: assistantMsg.id,
            threadId: options.threadId,
            toolName: tc.name,
            riskLevel,
            args: repairedArgs.args,
            argsJson: repairedArgs.rawRepaired,
          };

          checkpoint = await saveCheckpoint(
            checkpointId,
            options.threadId,
            'waiting_approval',
            stepsUsed,
            'waiting_approval',
            { plan, pendingApproval },
            options.onCheckpoint,
          );

          options.onToolEvent?.({
            type: 'tool_approval',
            toolCallId: persistedCall.id,
            toolName: tc.name,
            riskLevel,
          });

          const decision: ApprovalDecision | null = options.onApprovalRequired
            ? await options.onApprovalRequired(pendingApproval)
            : null;

          if (decision === null || options.signal?.aborted) {
            await messagesRepo.updateToolCallStatus(
              persistedCall.id,
              'failed',
              JSON.stringify({ ok: false, content: INTERRUPTED_TOOL_CONTENT }),
            );
            await flushUnansweredToolCalls();
            if (plan[1]) plan[1].status = 'failed';
            emitPlan();
            checkpoint = await saveCheckpoint(
              checkpointId,
              options.threadId,
              'failed',
              stepsUsed,
              'failed',
              { plan, reason: 'aborted_during_approval' },
              options.onCheckpoint,
            );
            return {
              status: 'aborted',
              finalContent,
              stepsUsed,
              messagesCreated,
              checkpoint,
              plan,
            };
          }

          if (decision === 'reject') {
            const rejectedContent = `User rejected "${tc.name}".`;
            await messagesRepo.updateToolCallStatus(
              persistedCall.id,
              'rejected',
              JSON.stringify({ ok: false, content: rejectedContent }),
            );
            options.onToolEvent?.({
              type: 'tool_rejected',
              toolCallId: persistedCall.id,
              toolName: tc.name,
            });
            const toolMsg = await messagesRepo.addMessage({
              threadId: options.threadId,
              role: 'tool',
              content: rejectedContent,
              toolCallId: tc.id,
              toolName: tc.name,
            });
            answeredToolCallIds.add(tc.id);
            messagesCreated.push(toolMsg);
            options.onMessagePersisted?.(toolMsg);
            workingHistory.push({
              role: 'tool',
              name: tc.name,
              toolCallId: tc.id,
              content: rejectedContent,
            });
            continue;
          }

          await messagesRepo.updateToolCallStatus(persistedCall.id, 'approved');
          checkpoint = await saveCheckpoint(
            checkpointId,
            options.threadId,
            'executing_tool',
            stepsUsed,
            'running',
            { plan, executingTool: tc.name },
            options.onCheckpoint,
          );
        }

        options.onToolEvent?.({
          type: 'tool_start',
          toolCallId: persistedCall.id,
          toolName: tc.name,
          riskLevel,
          argsJson: repairedArgs.rawRepaired,
        });

        const execResult = await registry.executeTool(
          tc.name,
          repairedArgs.ok ? repairedArgs.args : tc.arguments,
          {
            threadId: options.threadId,
            projectId,
            stepIndex: stepsUsed,
            signal: options.signal,
          },
        );

        await messagesRepo.updateToolCallStatus(
          persistedCall.id,
          execResult.ok ? 'completed' : 'failed',
          JSON.stringify(execResult),
        );

        options.onToolEvent?.({
          type: 'tool_finish',
          toolCallId: persistedCall.id,
          toolName: tc.name,
          ok: execResult.ok,
          content: execResult.content,
        });

        const toolMsg = await messagesRepo.addMessage({
          threadId: options.threadId,
          role: 'tool',
          content: execResult.content,
          toolCallId: tc.id,
          toolName: tc.name,
        });
        answeredToolCallIds.add(tc.id);
        messagesCreated.push(toolMsg);
        options.onMessagePersisted?.(toolMsg);
        workingHistory.push({
          role: 'tool',
          name: tc.name,
          toolCallId: tc.id,
          content: execResult.content,
        });
      }
      pendingToolCallsForStep = [];
    }

    // Strict maxSteps guard reached without terminal assistant response.
    await flushUnansweredToolCalls();
    const guardMessage = `Stopped after reaching maxSteps limit (${maxSteps}).`;
    if (plan[1]) plan[1].status = 'failed';
    emitPlan();
    checkpoint = await saveCheckpoint(
      checkpointId,
      options.threadId,
      'failed',
      stepsUsed,
      'failed',
      { plan, reason: 'max_steps_reached' },
      options.onCheckpoint,
    );
    return {
      status: 'failed',
      finalContent,
      stepsUsed,
      messagesCreated,
      checkpoint,
      plan,
      lastError: guardMessage,
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Agent turn failed unexpectedly.';
    await flushUnansweredToolCalls();
    if (inFlightPartialContent.trim().length > 0) {
      finalContent = inFlightPartialContent;
      try {
        const partialMsg = await messagesRepo.addMessage({
          threadId: options.threadId,
          role: 'assistant',
          content: inFlightPartialContent,
        });
        messagesCreated.push(partialMsg);
        options.onMessagePersisted?.(partialMsg);
      } catch {
        // Best-effort persistence for partial text.
      }
    }
    if (plan[1]?.status === 'in_progress') {
      plan[1].status = 'failed';
    }
    emitPlan();
    checkpoint = await saveCheckpoint(
      checkpointId,
      options.threadId,
      'failed',
      stepsUsed,
      'failed',
      { plan, error: message },
      options.onCheckpoint,
    );
    return {
      status: 'failed',
      finalContent,
      stepsUsed,
      messagesCreated,
      checkpoint,
      plan,
      lastError: message,
    };
  }
}

/**
 * Resolves a previously paused `waiting_approval` tool call checkpoint.
 */
export async function resolvePendingToolCall(options: {
  approval: PendingToolApproval;
  decision: ApprovalDecision;
  registry: ToolExecutor;
  projectId?: string | null;
  checkpointId?: string;
  signal?: AbortSignal;
}): Promise<ToolExecutionResult> {
  if (options.decision === 'reject') {
    const result: ToolExecutionResult = {
      ok: false,
      content: `User rejected "${options.approval.toolName}".`,
    };
    await messagesRepo.updateToolCallStatus(
      options.approval.toolCallId,
      'rejected',
      JSON.stringify(result),
    );
    if (options.checkpointId) {
      await checkpointsRepo.updateCheckpointStatus(options.checkpointId, 'completed');
    }
    return result;
  }

  await messagesRepo.updateToolCallStatus(options.approval.toolCallId, 'approved');
  const result = await options.registry.executeTool(
    options.approval.toolName,
    options.approval.args,
    {
      threadId: options.approval.threadId,
      projectId: options.projectId ?? null,
      stepIndex: 0,
      signal: options.signal,
    },
  );
  await messagesRepo.updateToolCallStatus(
    options.approval.toolCallId,
    result.ok ? 'completed' : 'failed',
    JSON.stringify(result),
  );
  if (options.checkpointId) {
    await checkpointsRepo.updateCheckpointStatus(
      options.checkpointId,
      result.ok ? 'completed' : 'failed',
    );
  }
  return result;
}
