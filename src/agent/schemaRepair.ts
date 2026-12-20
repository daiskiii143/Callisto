import { streamChatCompletion } from '@/providers';

export interface ToolArgsRepairResult {
  ok: boolean;
  args: Record<string, unknown>;
  rawRepaired: string;
  repaired: boolean;
  usedModelRepair: boolean;
  errors: string[];
}

interface JsonSchemaLike {
  type?: string;
  properties?: Record<string, JsonSchemaLike>;
  required?: string[];
  enum?: unknown[];
  items?: JsonSchemaLike;
}

/**
 * Strips trailing commas before `}` or `]` outside double-quoted JSON strings.
 */
function stripTrailingCommas(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i] ?? '';
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === ',') {
      let j = i + 1;
      while (j < input.length && /\s/.test(input[j] ?? '')) {
        j += 1;
      }
      const next = input[j];
      if (next === '}' || next === ']') {
        continue;
      }
    }

    out += ch;
  }

  return out;
}

/**
 * Extracts a likely JSON object/array from markdown fences or noisy wrapper text.
 */
export function extractJsonCandidate(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }

  const fenceMatch = /```(?:json|JSON)?\s*([\s\S]*?)```/.exec(trimmed);
  const unfenced = fenceMatch?.[1]?.trim() ?? trimmed;

  const firstBrace = unfenced.indexOf('{');
  const lastBrace = unfenced.lastIndexOf('}');
  let candidate = unfenced;
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidate = unfenced.slice(firstBrace, lastBrace + 1);
  }

  return stripTrailingCommas(candidate).trim();
}

function matchesType(value: unknown, expectedType: string): boolean {
  switch (expectedType) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'array':
      return Array.isArray(value);
    case 'object':
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    case 'null':
      return value === null;
    default:
      return true;
  }
}

function validateNode(
  value: unknown,
  schema: JsonSchemaLike,
  path: string,
  errors: string[],
): void {
  if (schema.type && !matchesType(value, schema.type)) {
    errors.push(`${path}: expected ${schema.type}`);
    return;
  }

  if (schema.enum && !schema.enum.some((item) => item === value)) {
    errors.push(`${path}: value not in allowed enum`);
  }

  if (
    schema.type === 'object' &&
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value)
  ) {
    const obj = value as Record<string, unknown>;
    if (schema.required) {
      for (const reqKey of schema.required) {
        if (!(reqKey in obj) || obj[reqKey] === undefined) {
          errors.push(`${path}.${reqKey}: required field missing`);
        }
      }
    }
    if (schema.properties) {
      for (const [key, propSchema] of Object.entries(schema.properties)) {
        if (key in obj && obj[key] !== undefined) {
          validateNode(obj[key], propSchema, `${path}.${key}`, errors);
        }
      }
    }
  }

  if (schema.type === 'array' && Array.isArray(value) && schema.items) {
    for (let i = 0; i < value.length; i += 1) {
      validateNode(value[i], schema.items, `${path}[${i}]`, errors);
    }
  }
}

/**
 * Validates an unknown parsed value against a lightweight JSON Schema object.
 */
export function validateAgainstSchema(
  value: unknown,
  schema: Record<string, unknown>,
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  validateNode(value, schema as JsonSchemaLike, '$', errors);
  return { valid: errors.length === 0, errors };
}

function tryParseObject(
  raw: string,
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { ok: true, value: parsed as Record<string, unknown> };
    }
    return { ok: false, error: 'Tool arguments must be a JSON object.' };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Invalid JSON.',
    };
  }
}

export interface RepairToolArgsOptions {
  /** Allow a single-shot LLM repair call if deterministic cleanup fails. */
  allowModelRepair?: boolean;
  signal?: AbortSignal;
}

/**
 * Parses, validates, and deterministically repairs malformed tool arguments
 * (fenced markdown, wrapper prose, trailing commas). Optionally runs a single
 * model-assisted repair pass when `allowModelRepair` is enabled.
 */
export async function parseAndRepairToolArgs(
  rawInput: string | Record<string, unknown>,
  schema: Record<string, unknown>,
  options: RepairToolArgsOptions = {},
): Promise<ToolArgsRepairResult> {
  if (typeof rawInput !== 'string') {
    const validation = validateAgainstSchema(rawInput, schema);
    return {
      ok: validation.valid,
      args: rawInput,
      rawRepaired: JSON.stringify(rawInput),
      repaired: false,
      usedModelRepair: false,
      errors: validation.errors,
    };
  }

  const trimmed = rawInput.trim() || '{}';
  const direct = tryParseObject(trimmed);
  if (direct.ok) {
    const validation = validateAgainstSchema(direct.value, schema);
    if (validation.valid) {
      return {
        ok: true,
        args: direct.value,
        rawRepaired: trimmed,
        repaired: false,
        usedModelRepair: false,
        errors: [],
      };
    }
    if (!options.allowModelRepair) {
      return {
        ok: false,
        args: direct.value,
        rawRepaired: trimmed,
        repaired: false,
        usedModelRepair: false,
        errors: validation.errors,
      };
    }
  }

  const cleaned = extractJsonCandidate(trimmed);
  const repairedAttempt = tryParseObject(cleaned);
  let lastErrors: string[] = repairedAttempt.ok
    ? validateAgainstSchema(repairedAttempt.value, schema).errors
    : [repairedAttempt.error];

  if (repairedAttempt.ok && lastErrors.length === 0) {
    return {
      ok: true,
      args: repairedAttempt.value,
      rawRepaired: cleaned,
      repaired: cleaned !== trimmed,
      usedModelRepair: false,
      errors: [],
    };
  }

  if (options.allowModelRepair && !options.signal?.aborted) {
    try {
      const result = await streamChatCompletion({
        maxRetries: 0,
        maxTokens: 512,
        temperature: 0,
        signal: options.signal,
        systemPrompt:
          'Return ONLY a valid JSON object matching the target schema. No prose, no markdown fences.',
        messages: [
          {
            role: 'user',
            content: `Target schema:\n${JSON.stringify(schema)}\n\nValidation errors:\n${lastErrors.join('; ')}\n\nBroken input:\n${trimmed}`,
          },
        ],
      });
      const candidate = extractJsonCandidate(result.content);
      const llmParsed = tryParseObject(candidate);
      if (llmParsed.ok) {
        const validation = validateAgainstSchema(llmParsed.value, schema);
        return {
          ok: validation.valid,
          args: llmParsed.value,
          rawRepaired: candidate,
          repaired: true,
          usedModelRepair: true,
          errors: validation.errors,
        };
      }
      lastErrors = [llmParsed.error];
    } catch (error) {
      lastErrors = [
        error instanceof Error ? error.message : 'Model repair call failed.',
      ];
    }
  }

  return {
    ok: false,
    args: repairedAttempt.ok ? repairedAttempt.value : {},
    rawRepaired: cleaned,
    repaired: cleaned !== trimmed,
    usedModelRepair: false,
    errors: lastErrors,
  };
}
