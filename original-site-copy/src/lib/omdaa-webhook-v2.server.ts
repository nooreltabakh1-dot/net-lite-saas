const SUPPORTED_EVENTS = new Set([
  "message.received",
  "session.connected",
  "session.disconnected",
]);

function safeEqualHex(actual: string, expected: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(actual) || actual.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index++) {
    difference |= actual.toLowerCase().charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
}

export async function omdaaWebhookV2HmacHex(secret: string, rawBody: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(rawBody),
  );
  return Array.from(new Uint8Array(signature), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function verifyOmdaaWebhookV2Signature(
  rawBody: string,
  suppliedSignature: string | null,
  secret: string,
): Promise<boolean> {
  if (!secret || !suppliedSignature || !/^[0-9a-f]{64}$/i.test(suppliedSignature)) {
    return false;
  }
  const expected = await omdaaWebhookV2HmacHex(secret, rawBody);
  return safeEqualHex(suppliedSignature, expected);
}

export async function omdaaWebhookV2PayloadFingerprint(rawBody: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rawBody));
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export function isOmdaaWebhookV2Timestamp(value: string): boolean {
  return /^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2})$/.test(value)
    && Number.isFinite(Date.parse(value));
}

export function isSupportedOmdaaWebhookV2Event(value: string): boolean {
  return SUPPORTED_EVENTS.has(value);
}
