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

export function normalizeOmdaaWebhookV2Timestamp(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  if (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value))
  ) {
    return new Date(value).toISOString();
  }
  return null;
}

export type OmdaaWebhookV2Payload = {
  event: "chats.sync" | "contacts.sync" | "message.received";
  timestamp: string;
  userId: string;
  sessionId: string;
  body: Record<string, unknown>;
};

export function parseOmdaaWebhookV2Payload(value: unknown): OmdaaWebhookV2Payload | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const userId = body["userId"];
  const sessionId = body["sessionId"];
  const timestamp = normalizeOmdaaWebhookV2Timestamp(body["timestamp"]);

  if (
    typeof userId !== "string" || !userId.trim() || userId.length > 256 ||
    typeof sessionId !== "string" || !sessionId.trim() || sessionId.length > 256 ||
    !timestamp
  ) return null;

  let event: OmdaaWebhookV2Payload["event"] | null = null;
  if (Array.isArray(body["chats"])) {
    event = "chats.sync";
  } else if (Array.isArray(body["contacts"])) {
    event = "contacts.sync";
  } else if (
    body["message"] && typeof body["message"] === "object" &&
    !Array.isArray(body["message"]) &&
    typeof body["from"] === "string" &&
    typeof body["sender"] === "string" &&
    body["type"] === "received"
  ) {
    event = "message.received";
  }

  if (!event) return null;
  return { event, timestamp, userId, sessionId, body };
}
