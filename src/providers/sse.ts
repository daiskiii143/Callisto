import { fetch as expoFetch } from 'expo/fetch';

export interface SseMessage {
  event?: string;
  data: string;
  id?: string;
}

export interface PostSseStreamOptions {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs?: number;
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

export interface SseLineParser {
  push: (chunk: string) => void;
  finish: () => void;
}

/**
 * Incremental SSE frame parser handling CRLF/LF, multi-line `data:` fields,
 * `event:` headers, `id:` fields, and comment keep-alives across chunk splits.
 */
export function createSseLineParser(
  onMessage: (message: SseMessage) => void,
): SseLineParser {
  let buffer = '';
  let currentEvent: string | undefined;
  let currentId: string | undefined;
  let dataLines: string[] = [];

  const dispatch = () => {
    if (dataLines.length === 0) {
      currentEvent = undefined;
      currentId = undefined;
      return;
    }
    const data = dataLines.join('\n');
    const msg: SseMessage = {
      event: currentEvent,
      id: currentId,
      data,
    };
    currentEvent = undefined;
    currentId = undefined;
    dataLines = [];
    onMessage(msg);
  };

  const processLine = (rawLine: string) => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line === '') {
      dispatch();
      return;
    }
    if (line.startsWith(':')) {
      return;
    }
    const colonIdx = line.indexOf(':');
    const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
    let value = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }

    if (field === 'data') {
      dataLines.push(value);
    } else if (field === 'event') {
      currentEvent = value;
    } else if (field === 'id') {
      currentId = value;
    }
  };

  return {
    push(chunk: string) {
      if (!chunk) {
        return;
      }
      buffer += chunk;
      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx);
        buffer = buffer.slice(newlineIdx + 1);
        processLine(line);
        newlineIdx = buffer.indexOf('\n');
      }
    },
    finish() {
      if (buffer.length > 0) {
        processLine(buffer);
        buffer = '';
      }
      dispatch();
    },
  };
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
      if (value) {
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
  const timeoutMs = options.timeoutMs ?? 60_000;
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(options.signal?.reason);
  };

  if (options.signal?.aborted) {
    throw createAbortError();
  }
  options.signal?.addEventListener('abort', onExternalAbort);

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let receivedAnyEvent = false;
  const wrappedOptions: PostSseStreamOptions = {
    ...options,
    onMessage(msg) {
      receivedAnyEvent = true;
      options.onMessage(msg);
    },
  };

  try {
    let usedStream = false;
    try {
      usedStream = await streamWithExpoFetch(wrappedOptions, controller.signal);
    } catch (error) {
      if (error instanceof ProviderHttpError) {
        throw error;
      }
      if (timedOut) {
        throw new ProviderHttpError('Provider request timed out.', {
          isTimeout: true,
          retryable: true,
        });
      }
      if (options.signal?.aborted || isAbortLike(error)) {
        throw createAbortError();
      }
      if (receivedAnyEvent) {
        throw new ProviderHttpError(
          error instanceof Error ? error.message : 'Stream interrupted.',
          { isNetworkError: true, retryable: false },
        );
      }
      // Fall back to progressive XHR only if expo/fetch failed before streaming started.
      usedStream = false;
    }

    if (!usedStream) {
      await streamWithXhr(wrappedOptions, controller.signal);
    }
  } catch (error) {
    if (error instanceof ProviderHttpError) {
      throw error;
    }
    if (timedOut) {
      throw new ProviderHttpError('Provider request timed out.', {
        isTimeout: true,
        retryable: true,
      });
    }
    if (options.signal?.aborted || isAbortLike(error)) {
      throw createAbortError();
    }
    throw new ProviderHttpError(
      error instanceof Error ? error.message : 'Network error connecting to provider.',
      { isNetworkError: true, retryable: true },
    );
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
}
