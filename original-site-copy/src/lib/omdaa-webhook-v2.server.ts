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
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function verifyOmdaaWebhookV2Signature(
  rawBody: string,
  suppliedSignature: string | null,
  secret: string,
): Promise<boolean> {
  if (!secret || !suppliedSignature) return false;
  const normalized = suppliedSignature.trim().replace(/^sha256=/i, "");
  if (!/^[0-9a-f]{64}$/i.test(normalized)) return false;
  const expected = await omdaaWebhookV2HmacHex(secret, rawBody);
  return safeEqualHex(normalized, expected);
}

export async function omdaaWebhookV2PayloadFingerprint(rawBody: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rawBody));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function normalizeOmdaaWebhookV2Timestamp(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  if (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value))
  ) return new Date(value).toISOString();
  return null;
}

const SUPPORTED_EVENTS = new Set([
  "message.incoming", "message.sent", "message.delivered", "message.read",
  "session.connected", "session.disconnected", "group.created", "group.updated",
  // Backward compatibility for the three complete body samples previously supplied.
  "chats.sync", "contacts.sync", "message.received",
]);

export type OmdaaWebhookV2Payload = {
  event: string;
  timestamp: string | null;
  userId: string | null;
  sessionId: string | null;
  data: Record<string, unknown>;
  body: Record<string, unknown>;
};

export function parseOmdaaWebhookV2Payload(value: unknown): OmdaaWebhookV2Payload | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const nestedData = body["data"];
  const data = nestedData && typeof nestedData === "object" && !Array.isArray(nestedData)
    ? nestedData as Record<string, unknown>
    : body;
  let event = typeof body["event"] === "string" ? body["event"] : "";

  if (!event) {
    if (Array.isArray(body["chats"])) event = "chats.sync";
    else if (Array.isArray(body["contacts"])) event = "contacts.sync";
    else if (
      body["message"] && typeof body["message"] === "object" &&
      !Array.isArray(body["message"]) && body["type"] === "received"
    ) event = "message.received";
  }
  if (!SUPPORTED_EVENTS.has(event)) return null;

  const userId = typeof body["userId"] === "string" && body["userId"].trim()
    ? body["userId"] : null;
  const sessionIdValue = body["sessionId"] ?? data["sessionId"];
  const sessionId = typeof sessionIdValue === "string" && sessionIdValue.trim()
    ? sessionIdValue : null;
  const timestamp = normalizeOmdaaWebhookV2Timestamp(body["timestamp"] ?? data["timestamp"]);

  return { event, timestamp, userId, sessionId, data, body };
}
