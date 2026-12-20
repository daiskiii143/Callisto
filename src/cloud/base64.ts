const BASE64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const DECODE_TABLE = new Int16Array(128).fill(-1);
for (let i = 0; i < BASE64_CHARS.length; i += 1) {
  DECODE_TABLE[BASE64_CHARS.charCodeAt(i)] = i;
}

function utf8BytesToString(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b1 = bytes[i++] ?? 0;
    if (b1 < 0x80) {
      out += String.fromCharCode(b1);
    } else if (b1 >= 0xc0 && b1 < 0xe0) {
      const b2 = bytes[i++] ?? 0;
      out += String.fromCharCode(((b1 & 0x1f) << 6) | (b2 & 0x3f));
    } else if (b1 >= 0xe0 && b1 < 0xf0) {
      const b2 = bytes[i++] ?? 0;
      const b3 = bytes[i++] ?? 0;
      out += String.fromCharCode(
        ((b1 & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f),
      );
    } else {
      const b2 = bytes[i++] ?? 0;
      const b3 = bytes[i++] ?? 0;
      const b4 = bytes[i++] ?? 0;
      const cp =
        (((b1 & 0x07) << 18) |
          ((b2 & 0x3f) << 12) |
          ((b3 & 0x3f) << 6) |
          (b4 & 0x3f)) -
        0x10000;
      out += String.fromCharCode(
        0xd800 + ((cp >> 10) & 0x3ff),
        0xdc00 + (cp & 0x3ff),
      );
    }
  }
  return out;
}

function stringToUtf8Bytes(input: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(input);
  }
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    let cp = input.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (next - 0xdc00);
        i += 1;
      }
    }
    if (cp < 0x80) {
      bytes.push(cp);
    } else if (cp < 0x800) {
      bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      bytes.push(
        0xe0 | (cp >> 12),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

/**
 * Decodes a base64 string (including GitHub newline-wrapped payloads) into
 * valid UTF-8 text safely in Hermes without Node `Buffer` or Latin-1 `atob` bugs.
 */
export function decodeBase64Utf8(base64: string): string {
  const clean = base64.replace(/\s+/g, '');
  if (!clean) {
    return '';
  }

  const output: number[] = [];
  let buffer = 0;
  let bits = 0;

  for (let i = 0; i < clean.length; i += 1) {
    const code = clean.charCodeAt(i);
    if (code === 61 /* '=' */) {
      break;
    }
    if (code >= 128) {
      continue;
    }
    const val = DECODE_TABLE[code] ?? -1;
    if (val === -1) {
      continue;
    }
    buffer = (buffer << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output.push((buffer >> bits) & 0xff);
    }
  }

  return utf8BytesToString(new Uint8Array(output));
}

/**
 * Encodes UTF-8 text into standard base64 safely in Hermes without Node `Buffer`.
 */
export function encodeBase64Utf8(text: string): string {
  const bytes = stringToUtf8Bytes(text);
  let out = '';

  for (let i = 0; i < bytes.length; i += 3) {
    const b1 = bytes[i] ?? 0;
    const hasB2 = i + 1 < bytes.length;
    const hasB3 = i + 2 < bytes.length;
    const b2 = hasB2 ? (bytes[i + 1] ?? 0) : 0;
    const b3 = hasB3 ? (bytes[i + 2] ?? 0) : 0;

    const triplet = (b1 << 16) | (b2 << 8) | b3;
    out += BASE64_CHARS[(triplet >> 18) & 0x3f] ?? '';
    out += BASE64_CHARS[(triplet >> 12) & 0x3f] ?? '';
    out += hasB2 ? (BASE64_CHARS[(triplet >> 6) & 0x3f] ?? '') : '=';
    out += hasB3 ? (BASE64_CHARS[triplet & 0x3f] ?? '') : '=';
  }

  return out;
}
