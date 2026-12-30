/**
 * RFC 8785 JSON Canonicalization Scheme (JCS) + Isomorphic Web Crypto SHA-256 / HMAC-SHA256.
 * Works identically in Node.js (v20+/v26+) and modern browsers via globalThis.crypto.subtle.
 */

export function canonicalizeJcs(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  const type = typeof value;
  if (type === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (type === 'number') {
    const num = value as number;
    if (!Number.isFinite(num)) {
      throw new Error(`RFC 8785 JCS prohibits non-finite number: ${String(num)}`);
    }
    if (Object.is(num, -0)) {
      return '0';
    }
    return JSON.stringify(num);
  }
  if (type === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const parts = value.map((item) =>
      item === undefined || typeof item === 'function' || typeof item === 'symbol'
        ? 'null'
        : canonicalizeJcs(item)
    );
    return `[${parts.join(',')}]`;
  }
  if (type === 'object') {
    const obj = value as Record<string, unknown>;
    // RFC 8785 requires sorting keys by UTF-16 code units (JavaScript default sort)
    const keys = Object.keys(obj)
      .filter((k) => {
        const v = obj[k];
        return v !== undefined && typeof v !== 'function' && typeof v !== 'symbol';
      })
      .sort();
    const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJcs(obj[k])}`);
    return `{${entries.join(',')}}`;
  }
  throw new Error(`Unsupported JCS value type: ${type}`);
}

const textEncoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API (globalThis.crypto.subtle) is required.');
  }
  return subtle;
}

export async function sha256Hex(input: string): Promise<string> {
  const data = textEncoder.encode(input);
  const digest = await getSubtle().digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

export async function sha256JcsHex(value: unknown): Promise<string> {
  return sha256Hex(canonicalizeJcs(value));
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const subtle = getSubtle();
  const key = await subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await subtle.sign('HMAC', key, textEncoder.encode(message));
  return bytesToHex(new Uint8Array(sig));
}

export function constantTimeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function verifyHmacSha256Hex(
  secret: string,
  message: string,
  expectedHex: string
): Promise<boolean> {
  const actual = await hmacSha256Hex(secret, message);
  return constantTimeHexEqual(actual, expectedHex);
}
