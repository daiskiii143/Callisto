import type { ChatMessageInput, ToolCallRecordLite } from '@/providers';
import type { MessageRecord } from '@/storage';

export function parseStoredToolCalls(raw: string | null): ToolCallRecordLite[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    const calls: ToolCallRecordLite[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof (item as ToolCallRecordLite).id === 'string' &&
        typeof (item as ToolCallRecordLite).name === 'string'
      ) {
        calls.push({
          id: (item as ToolCallRecordLite).id,
          name: (item as ToolCallRecordLite).name,
          arguments:
            typeof (item as ToolCallRecordLite).arguments === 'string'
              ? (item as ToolCallRecordLite).arguments
              : '{}',
        });
      }
    }
    return calls;
  } catch {
    return [];
  }
}

export function toChatHistory(records: readonly MessageRecord[]): ChatMessageInput[] {
  const result: ChatMessageInput[] = [];

  for (let i = 0; i < records.length; i += 1) {
    const msg = records[i];
    if (!msg) {
      continue;
    }

    if (msg.role === 'user' || msg.role === 'system') {
      result.push({
        role: msg.role,
        content: msg.content,
      });
      continue;
    }

    if (msg.role === 'assistant') {
      const toolCalls = parseStoredToolCalls(msg.toolCallsJson);
      const hasContent = msg.content.trim().length > 0;

      if (toolCalls.length === 0) {
        if (hasContent) {
          result.push({
            role: 'assistant',
            content: msg.content,
          });
        }
        continue;
      }

      const expectedIds = new Set(toolCalls.map((tc) => tc.id).filter(Boolean));
      const matchedTools: ChatMessageInput[] = [];
      const matchedIds = new Set<string>();

      let j = i + 1;
      while (j < records.length) {
        const next = records[j];
        if (!next || next.role === 'user' || next.role === 'assistant') {
          break;
        }
        if (next.role === 'tool') {
          const callId = next.toolCallId?.trim() ?? '';
          if (callId && expectedIds.has(callId) && !matchedIds.has(callId)) {
            matchedIds.add(callId);
            matchedTools.push({
              role: 'tool',
              content: next.content,
              toolCallId: callId,
              ...(next.toolName ? { name: next.toolName } : {}),
            });
          }
        }
        j += 1;
      }

      // Safety net: only keep toolCalls if EVERY call has a matching tool row
      // before the next user/assistant boundary. Otherwise drop toolCalls and matched tool rows.
      if (expectedIds.size > 0 && matchedIds.size === expectedIds.size) {
        result.push({
          role: 'assistant',
          content: msg.content,
          toolCalls,
        });
        result.push(...matchedTools);
      } else if (hasContent) {
        result.push({
          role: 'assistant',
          content: msg.content,
        });
      }

      // Advance past the contiguous tool/system tail we just inspected.
      i = j - 1;
      continue;
    }

    // Drop orphaned tool rows with no preceding matching assistant message.
  }

  return result;
}
