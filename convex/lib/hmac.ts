export const TIMESTAMP_HEADER = "x-ll-timestamp";
export const SIGNATURE_HEADER = "x-ll-signature";
export const MAX_TIMESTAMP_DRIFT_SECONDS = 300; // 5 minutes

export interface CanonicalSignatureInput {
  timestamp: string | number;
  method: string;
  path: string;
  rawBody: string;
}

/**
 * Builds the canonical message signed in both directions:
 * `${timestamp}.${METHOD}.${path}.${rawBody}`
 */
export function buildCanonicalString(input: CanonicalSignatureInput): string {
  return `${String(input.timestamp)}.${input.method.toUpperCase()}.${input.path}.${input.rawBody}`;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  const normalized = hex.trim().toLowerCase();
  if (normalized.length !== 64 || !/^[0-9a-f]{64}$/.test(normalized)) {
    return null;
  }
  const buffer = new ArrayBuffer(32);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < 64; i += 2) {
    bytes[i / 2] = Number.parseInt(normalized.slice(i, i + 2), 16);
  }
  return bytes;
}

/**
 * Computes the hex-encoded HMAC-SHA256 signature for `timestamp.method.path.rawBody`.
 */
export async function computeHmacSignature(
  secret: string,
  input: CanonicalSignatureInput,
): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const canonical = buildCanonicalString(input);
  const signatureBuffer = await crypto.subtle.sign("HMAC", key, encoder.encode(canonical));
  return bytesToHex(new Uint8Array(signatureBuffer));
}

/**
 * Creates `x-ll-timestamp` and `x-ll-signature` headers for an outgoing signed HTTP call.
 */
export async function createSignedHeaders(
  secret: string,
  input: { method: string; path: string; rawBody: string; timestampSeconds?: number },
): Promise<Record<string, string>> {
  const timestamp = String(input.timestampSeconds ?? Math.floor(Date.now() / 1000));
  const signature = await computeHmacSignature(secret, {
    timestamp,
    method: input.method,
    path: input.path,
    rawBody: input.rawBody,
  });

  return {
    [TIMESTAMP_HEADER]: timestamp,
    [SIGNATURE_HEADER]: signature,
  };
}

export type SignatureVerificationResult =
  { valid: true; timestampSeconds: number } | { valid: false; reason: string };

/**
 * Verifies an incoming signed HTTP request:
 * - Both `x-ll-timestamp` and `x-ll-signature` headers must be present
 * - Timestamp must be within ±5 minutes (`MAX_TIMESTAMP_DRIFT_SECONDS`)
 * - HMAC-SHA256 over `timestamp.METHOD.path.rawBody` is verified in constant time via Web Crypto
 */
export async function verifySignedRequest(params: {
  secret: string;
  method: string;
  path: string;
  rawBody: string;
  timestampHeader: string | null;
  signatureHeader: string | null;
  nowSeconds?: number;
}): Promise<SignatureVerificationResult> {
  if (!params.secret || params.secret.trim().length === 0) {
    return { valid: false, reason: "Server HMAC secret is not configured." };
  }
  if (!params.timestampHeader) {
    return { valid: false, reason: `Missing ${TIMESTAMP_HEADER} header.` };
  }
  if (!params.signatureHeader) {
    return { valid: false, reason: `Missing ${SIGNATURE_HEADER} header.` };
  }

  if (!/^\d+$/.test(params.timestampHeader.trim())) {
    return { valid: false, reason: "Invalid timestamp format: expected integer Unix seconds." };
  }

  const timestampSeconds = Number(params.timestampHeader.trim());
  const nowSeconds = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const drift = Math.abs(nowSeconds - timestampSeconds);

  if (drift > MAX_TIMESTAMP_DRIFT_SECONDS) {
    return {
      valid: false,
      reason: `Timestamp expired or too far in the future (drift ${drift}s > ${MAX_TIMESTAMP_DRIFT_SECONDS}s).`,
    };
  }

  const cleanHex = params.signatureHeader.startsWith("sha256=")
    ? params.signatureHeader.slice(7)
    : params.signatureHeader;
  const signatureBytes = hexToBytes(cleanHex);
  if (!signatureBytes) {
    return { valid: false, reason: "Malformed HMAC-SHA256 hex signature." };
  }

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(params.secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );

  const canonical = buildCanonicalString({
    timestamp: timestampSeconds,
    method: params.method,
    path: params.path,
    rawBody: params.rawBody,
  });

  const matches = await crypto.subtle.verify(
    "HMAC",
    key,
    signatureBytes,
    encoder.encode(canonical),
  );

  if (!matches) {
    return { valid: false, reason: "HMAC signature mismatch." };
  }

  return { valid: true, timestampSeconds };
}
