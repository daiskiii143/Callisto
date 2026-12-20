import type { ChatMessageInput } from '@/providers';

import type { ContextCompressionResult } from './types';

const DEFAULT_MAX_CONTEXT_TOKENS = 12_000;
const DEFAULT_RESERVE_OUTPUT_TOKENS = 2_048;
const DEFAULT_KEEP_RECENT = 6;
const MAX_SINGLE_TOOL_CHARS = 1_800;
const MAX_SUMMARY_CHARS = 2_400;

/**
 * Conservative token estimate suitable for budgeting across OpenAI, Gemini,
 * Anthropic, and smaller free-tier models without bundling a heavy tokenizer.
 */
export function estimateTokens(text: string): number {
  if (!text) {
    return 0;
  }
  const byChars = Math.ceil(text.length / 3.6);
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const byWords = Math.ceil(words * 1.35);
  return Math.max(byChars, byWords);
}

export function estimateMessagesTokens(messages: readonly ChatMessageInput[]): number {
  let total = 0;
  for (const msg of messages) {
    total += 4 + estimateTokens(msg.content);
    if (msg.toolCalls) {
      for (const tc of msg.toolCalls) {
        total += 6 + estimateTokens(tc.name) + estimateTokens(tc.arguments);
      }
    }
  }
  return total;
}

function truncateToolOutput(content: string, maxChars = MAX_SINGLE_TOOL_CHARS): string {
  if (content.length <= maxChars) {
    return content;
  }
  const headSize = Math.floor(maxChars * 0.6);
  const tailSize = Math.floor(maxChars * 0.25);
  const omitted = content.length - headSize - tailSize;
  return `${content.slice(0, headSize)}\n...[truncated ${omitted} chars]...\n${content.slice(content.length - tailSize)}`;
}

function clipLine(text: string, maxLen: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= maxLen) {
    return flat;
  }
  return `${flat.slice(0, maxLen - 3)}...`;
}

function buildRollingSummary(olderMessages: readonly ChatMessageInput[]): string {
  const bullets: string[] = [];
  for (const msg of olderMessages) {
    const label =
      msg.role === 'user'
        ? 'User'
        : msg.role === 'assistant'
          ? 'Assistant'
          : msg.role === 'tool'
            ? `Tool(${msg.name ?? 'call'})`
            : 'System';
    const snippet = clipLine(msg.content || '(empty)', msg.role === 'tool' ? 120 : 180);
    bullets.push(`- ${label}: ${snippet}`);
  }

  let combined = bullets.join('\n');
  if (combined.length > MAX_SUMMARY_CHARS) {
    // Keep earliest goals + most recent summarized context.
    const head = combined.slice(0, Math.floor(MAX_SUMMARY_CHARS * 0.4));
    const tail = combined.slice(combined.length - Math.floor(MAX_SUMMARY_CHARS * 0.52));
    combined = `${head}\n- ...[earlier turns omitted]...\n${tail}`;
  }

  return `[Rolling context summary of ${olderMessages.length} earlier messages]\n${combined}`;
}

export interface CompressContextOptions {
  messages: readonly ChatMessageInput[];
  systemPrompt?: string;
  maxContextTokens?: number;
  reserveOutputTokens?: number;
  keepRecentMessages?: number;
}

/**
 * Deterministically compresses older turns and oversized tool outputs without
 * mutating the input array or any persisted SQLite rows.
 */
export function compressContextMessages(
  options: CompressContextOptions,
): ContextCompressionResult {
  const maxContextTokens = options.maxContextTokens ?? DEFAULT_MAX_CONTEXT_TOKENS;
  const reserveOutputTokens = options.reserveOutputTokens ?? DEFAULT_RESERVE_OUTPUT_TOKENS;
  const keepRecent = Math.max(2, options.keepRecentMessages ?? DEFAULT_KEEP_RECENT);

  const systemTokens = options.systemPrompt ? estimateTokens(options.systemPrompt) + 6 : 0;
  const budget = Math.max(512, maxContextTokens - reserveOutputTokens - systemTokens);

  // Clone messages and gently cap huge individual tool outputs without mutating callers.
  const cloned: ChatMessageInput[] = options.messages.map((msg) => ({
    ...msg,
    content:
      msg.role === 'tool' ? truncateToolOutput(msg.content) : msg.content,
  }));

  const rawTokens = estimateMessagesTokens(cloned);
  if (rawTokens <= budget) {
    return {
      messages: cloned,
      summaryText: null,
      estimatedTokens: rawTokens + systemTokens,
      compressedCount: 0,
      wasCompressed: false,
    };
  }

  let splitIndex = Math.max(1, cloned.length - keepRecent);
  while (splitIndex < cloned.length - 1) {
    const older = cloned.slice(0, splitIndex);
    const recent = cloned.slice(splitIndex);
    const summaryText = buildRollingSummary(older);
    const summaryMsg: ChatMessageInput = {
      role: 'system',
      content: summaryText,
    };
    const candidate = [summaryMsg, ...recent];
    const candidateTokens = estimateMessagesTokens(candidate);
    if (candidateTokens <= budget) {
      return {
        messages: candidate,
        summaryText,
        estimatedTokens: candidateTokens + systemTokens,
        compressedCount: older.length,
        wasCompressed: true,
      };
    }
    splitIndex += 1;
  }

  // Final aggressive pass: summarize everything except the latest turn.
  const latest = cloned.slice(-1);
  const older = cloned.slice(0, -1);
  const summaryText = older.length > 0 ? buildRollingSummary(older) : null;
  const finalMessages: ChatMessageInput[] = summaryText
    ? [{ role: 'system', content: summaryText }, ...latest]
    : latest;

  return {
    messages: finalMessages,
    summaryText,
    estimatedTokens: estimateMessagesTokens(finalMessages) + systemTokens,
    compressedCount: older.length,
    wasCompressed: older.length > 0,
  };
}
