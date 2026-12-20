import { fetch as expoFetch } from 'expo/fetch';

import {
  createSseLineParser,
  type SseLineParser,
  type SseMessage,
} from './sseParser';

export { createSseLineParser, type SseLineParser, type SseMessage };

export interface PostSseStreamOptions {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  signal?: AbortSignal;
  /** Legacy per-attempt timeout override; applies to both first-byte and idle timers when set. */
  timeoutMs?: number;
  /** Timeout waiting for the first response chunk (default 40_000ms). */
  firstByteTimeoutMs?: number;
  /** Idle timeout reset on every received chunk (default 45_000ms). */
  idleTimeoutMs?: number;
  onMessage: (message: SseMessage) => void;
}

export class ProviderHttpError extends Error {
  readonly status?: number;
  readonly retryable: boolean;
  readonly isTimeout: boolean;
  readonly isAborted: boolean;
  readonly isNetworkError: boolean;
  readonly bodyText?: string;

  constructor(
    message: string,
    options: {
      status?: number;
      retryable?: boolean;
      isTimeout?: boolean;
      isAborted?: boolean;
      isNetworkError?: boolean;
      bodyText?: string;
    } = {},
  ) {
    super(message);
    this.name = 'ProviderHttpError';
    this.status = options.status;
    this.retryable = options.retryable ?? false;
    this.isTimeout = options.isTimeout ?? false;
    this.isAborted = options.isAborted ?? false;
    this.isNetworkError = options.isNetworkError ?? false;
    this.bodyText = options.bodyText;
  }
}

export function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

export function extractErrorMessage(rawBody: string, status: number): string {
  const trimmed = rawBody.trim();
  if (!trimmed) {
    return `Request failed with HTTP ${status}.`;
  }
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      return `HTTP ${status}: ${parsed.error.trim()}`;
    }
    if (
      parsed.error &&
      typeof parsed.error === 'object' &&
      typeof parsed.error.message === 'string' &&
      parsed.error.message.trim()
    ) {
      return `HTTP ${status}: ${parsed.error.message.trim()}`;
    }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return `HTTP ${status}: ${parsed.message.trim()}`;
    }
  } catch {
    // Non-JSON error response; fall through to clipped text.
  }
  const clipped = trimmed.length > 180 ? `${trimmed.slice(0, 180)}...` : trimmed;
  return `HTTP ${status}: ${clipped}`;
}

function createAbortError(message = 'Stream aborted.'): ProviderHttpError {
  return new ProviderHttpError(message, { isAborted: true, retryable: false });
}

function isAbortLike(error: unknown): boolean {
  if (error instanceof ProviderHttpError && error.isAborted) {
    return true;
  }
  if (error instanceof Error) {
    return (
      error.name === 'AbortError' ||
      error.message.toLowerCase().includes('abort')
    );
  }
  return false;
}

async function streamWithExpoFetch(
  options: PostSseStreamOptions,
  signal: AbortSignal,
  onChunk: () => void,
): Promise<boolean> {
  const response = await expoFetch(options.url, {
    method: 'POST',
    headers: {
      Accept: 'text/event-stream',
      'Content-Type': 'application/json',
      ...options.headers,
    },
    body: JSON.stringify(options.body),
    signal,
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new ProviderHttpError(extractErrorMessage(errorText, response.status), {
      status: response.status,
      retryable: isRetryableHttpStatus(response.status),
      bodyText: errorText,
    });
  }

  const body = response.body;
  if (!body || typeof body.getReader !== 'function') {
    // Capability missing; caller may fall back to XHR before emitting bytes.
    return false;
  }

  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  const parser = createSseLineParser(options.onMessage);

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      if (value && value.byteLength > 0) {
        onChunk();
        const text = decoder.decode(value, { stream: true });
        parser.push(text);
      }
    }
    const tail = decoder.decode();
    if (tail) {
      parser.push(tail);
    }
    parser.finish();
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Lock may already be released on abort.
    }
  }

  return true;
}

function streamWithXhr(
  options: PostSseStreamOptions,
  signal: AbortSignal,
  onChunk: () => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const parser = createSseLineParser(options.onMessage);
    let lastIndex = 0;
    let settled = false;

    const cleanup = () => {
      signal.removeEventListener('abort', handleAbort);
    };

    const fail = (error: ProviderHttpError) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(error);
    };

    const succeed = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve();
    };

    const handleAbort = () => {
      try {
        xhr.abort();
      } catch {
        // Ignore abort errors after settlement.
      }
      fail(createAbortError());
    };

    if (signal.aborted) {
      fail(createAbortError());
      return;
    }
    signal.addEventListener('abort', handleAbort);

    const consumeDelta = () => {
      const fullText = xhr.responseText ?? '';
      if (fullText.length > lastIndex) {
        onChunk();
        const delta = fullText.slice(lastIndex);
        lastIndex = fullText.length;
        parser.push(delta);
      }
    };

    xhr.open('POST', options.url, true);
    xhr.setRequestHeader('Accept', 'text/event-stream');
    xhr.setRequestHeader('Content-Type', 'application/json');
    for (const [key, value] of Object.entries(options.headers)) {
      xhr.setRequestHeader(key, value);
    }

    xhr.onprogress = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        consumeDelta();
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        consumeDelta();
        parser.finish();
        succeed();
        return;
      }
      const raw = xhr.responseText ?? '';
      fail(
        new ProviderHttpError(extractErrorMessage(raw, xhr.status), {
          status: xhr.status,
          retryable: isRetryableHttpStatus(xhr.status),
          bodyText: raw,
        }),
      );
    };

    xhr.onerror = () => {
      fail(
        new ProviderHttpError('Network error while connecting to provider.', {
          isNetworkError: true,
          retryable: true,
        }),
      );
    };

    xhr.ontimeout = () => {
      fail(
        new ProviderHttpError('Provider request timed out.', {
          isTimeout: true,
          retryable: true,
        }),
      );
    };

    xhr.send(JSON.stringify(options.body));
  });
}

/**
 * Streams an SSE POST response reliably across iOS, Android, and Web.
 * Prefers `expo/fetch` streaming `ReadableStream`, falling back cleanly to
 * progressive `XMLHttpRequest` delta parsing if streaming body APIs are missing.
 */
export async function postSseStream(options: PostSseStreamOptions): Promise<void> {
  const firstByteTimeoutMs = options.firstByteTimeoutMs ?? options.timeoutMs ?? 40_000;
  const idleTimeoutMs = options.idleTimeoutMs ?? options.timeoutMs ?? 45_000;
  const controller = new AbortController();
  let timedOut = false;
  let receivedFirstChunk = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const armTimer = (ms: number) => {
    clearTimer();
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, ms);
  };

  const onChunk = () => {
    receivedFirstChunk = true;
    armTimer(idleTimeoutMs);
  };

  const onExternalAbort = () => {
    clearTimer();
    controller.abort(options.signal?.reason);
  };

  if (options.signal?.aborted) {
    throw createAbortError();
  }
  options.signal?.addEventListener('abort', onExternalAbort);

  armTimer(firstByteTimeoutMs);

  let receivedAnyEvent = false;
  const wrappedOptions: PostSseStreamOptions = {
    ...options,
    onMessage(msg) {
      receivedAnyEvent = true;
      options.onMessage(msg);
    },
  };

  const timeoutMessage = () =>
    receivedFirstChunk
      ? `Stream idle timeout (${Math.round(idleTimeoutMs / 1000)}s with no data).`
      : `Provider did not respond within ${Math.round(firstByteTimeoutMs / 1000)}s.`;

  try {
    let usedStream = false;
    try {
      usedStream = await streamWithExpoFetch(
        wrappedOptions,
        controller.signal,
        onChunk,
      );
    } catch (error) {
      if (error instanceof ProviderHttpError) {
        throw error;
      }
      if (timedOut) {
        throw new ProviderHttpError(timeoutMessage(), {
          isTimeout: true,
          retryable: !receivedFirstChunk,
        });
      }
      if (options.signal?.aborted || isAbortLike(error)) {
        throw createAbortError();
      }
      if (receivedAnyEvent || receivedFirstChunk) {
        throw new ProviderHttpError(
          error instanceof Error ? error.message : 'Stream interrupted.',
          { isNetworkError: true, retryable: false },
        );
      }
      // Fall back to progressive XHR only if expo/fetch failed before streaming started.
      usedStream = false;
    }

    if (!usedStream) {
      armTimer(firstByteTimeoutMs);
      await streamWithXhr(wrappedOptions, controller.signal, onChunk);
    }
  } catch (error) {
    if (error instanceof ProviderHttpError) {
      throw error;
    }
    if (timedOut) {
      throw new ProviderHttpError(timeoutMessage(), {
        isTimeout: true,
        retryable: !receivedFirstChunk,
      });
    }
    if (options.signal?.aborted || isAbortLike(error)) {
      throw createAbortError();
    }
    throw new ProviderHttpError(
      error instanceof Error ? error.message : 'Network error connecting to provider.',
      { isNetworkError: true, retryable: !receivedFirstChunk },
    );
  } finally {
    clearTimer();
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
}
