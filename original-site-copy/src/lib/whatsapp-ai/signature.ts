/**
 * Signature and replay checks for Omdaa webhook deliveries.
 *
 * Omdaa signs the exact request body with HMAC-SHA256 when a secret is set on
 * the account webhook and sends `X-Webhook-Signature: sha256=<hex>` plus
 * `X-Webhook-Timestamp` (Unix seconds). Both helpers are pure so the route can
 * reject a forged or replayed delivery before it touches the database.
 */

const encoder = new TextEncoder();

async function hmacHex(secret: string, rawBody: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret.trim()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(rawBody));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function safeEqualHex(actual: string, expected: string): boolean {
  if (actual.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
}

/** Computes the lowercase hex HMAC Omdaa puts after `sha256=` in the header. */
export async function omdaaSignatureHex(secret: string, rawBody: string): Promise<string> {
  return hmacHex(secret, rawBody);
}

/**
 * True only when the delivery carries a signature that matches the raw body.
 * A missing secret or a missing/malformed header is always false: the route
 * treats that as a rejected delivery rather than an unsigned one it accepts.
 */
export async function verifyOmdaaSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
): Promise<boolean> {
  if (!secret.trim() || !signatureHeader) return false;
  const supplied = signatureHeader.trim().replace(/^sha256=/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(supplied)) return false;
  return safeEqualHex(supplied, await hmacHex(secret, rawBody));
}

/**
 * Rejects a replay of an old delivery. A missing timestamp header is accepted
 * so a provider change cannot silently stop every message; a present one must
 * be within the tolerance window in either direction.
 */
export function timestampWithinTolerance(
  timestampHeader: string | null,
  nowMs: number = Date.now(),
  toleranceMs: number = 5 * 60_000,
): boolean {
  if (!timestampHeader) return true;
  const raw = timestampHeader.trim();
  if (!raw) return true;
  const numeric = /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : Number.NaN;
  const timestampMs = Number.isFinite(numeric)
    ? (numeric > 1_000_000_000_000 ? numeric : numeric * 1000)
    : Date.parse(raw);
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return false;
  return Math.abs(nowMs - timestampMs) <= toleranceMs;
}
