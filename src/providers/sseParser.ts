export interface SseMessage {
  event?: string;
  data: string;
  id?: string;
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
