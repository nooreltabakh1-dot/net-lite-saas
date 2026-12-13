function safeEqualHex(actual: string, expected: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(actual) || actual.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index++) {
    difference |= actual.toLowerCase().charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
}

export async function omdaaWebhookV2HmacHex(secret: string, rawBody: string | Uint8Array): Promise<string> {
  const normalizedSecret = secret.trim();
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(normalizedSecret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const bodyBytes = typeof rawBody === "string" ? new TextEncoder().encode(rawBody) : rawBody;
  const signature = await crypto.subtle.sign("HMAC", key, bodyBytes);
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export type OmdaaWebhookV2SignatureStatus =
  | "valid"
  | "secret_missing"
  | "signature_missing"
  | "signature_format_invalid"
  | "signature_mismatch";

/** Returns a safe reason code only; never returns or logs the secret or signature. */
export async function diagnoseOmdaaWebhookV2Signature(
  rawBody: string | Uint8Array,
  suppliedSignature: string | null,
  secret: string,
): Promise<OmdaaWebhookV2SignatureStatus> {
  if (!secret.trim()) return "secret_missing";
  if (!suppliedSignature?.trim()) return "signature_missing";
  const normalized = suppliedSignature.trim().replace(/^sha256=/i, "");
  if (!/^[0-9a-f]{64}$/i.test(normalized)) return "signature_format_invalid";
  const expected = await omdaaWebhookV2HmacHex(secret, rawBody);
  return safeEqualHex(normalized, expected) ? "valid" : "signature_mismatch";
}

export async function verifyOmdaaWebhookV2Signature(
  rawBody: string | Uint8Array,
  suppliedSignature: string | null,
  secret: string,
): Promise<boolean> {
  return (await diagnoseOmdaaWebhookV2Signature(rawBody, suppliedSignature, secret)) === "valid";
}


export type OmdaaWebhookV2TimestampStatus = "valid" | "missing" | "invalid" | "stale" | "future";

/** Omdaa documents Unix-second timestamps; accept milliseconds and ISO values for provider compatibility. */
export function diagnoseOmdaaWebhookV2Timestamp(
  suppliedTimestamp: string | null,
  nowMs = Date.now(),
  toleranceMs = 5 * 60_000,
): { status: OmdaaWebhookV2TimestampStatus; ageSeconds: number | null } {
  if (!suppliedTimestamp?.trim()) return { status: "missing", ageSeconds: null };
  const value = suppliedTimestamp.trim();
  let timestampMs: number;
  if (/^\d+(?:\.\d+)?$/.test(value)) {
    const numeric = Number(value);
    timestampMs = numeric > 1_000_000_000_000 ? numeric : numeric * 1000;
  } else {
    timestampMs = Date.parse(value);
  }
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return { status: "invalid", ageSeconds: null };
  const deltaMs = nowMs - timestampMs;
  const ageSeconds = Math.round(deltaMs / 1000);
  if (deltaMs > toleranceMs) return { status: "stale", ageSeconds };
  if (deltaMs < -toleranceMs) return { status: "future", ageSeconds };
  return { status: "valid", ageSeconds };
}

export async function diagnoseOmdaaWebhookV2Signatures(
  rawBody: string | Uint8Array,
  primary: string | null,
  fallback: string | null,
  secret: string,
): Promise<{
  status: OmdaaWebhookV2SignatureStatus;
  acceptedHeader: "X-Webhook-Signature" | "X-Omdaa-Signature" | null;
  primaryStatus: OmdaaWebhookV2SignatureStatus;
  fallbackStatus: OmdaaWebhookV2SignatureStatus;
}> {
  if (!secret) return { status: "secret_missing", acceptedHeader: null, primaryStatus: "secret_missing", fallbackStatus: "secret_missing" };
  const [primaryStatus, fallbackStatus] = await Promise.all([
    diagnoseOmdaaWebhookV2Signature(rawBody, primary, secret),
    diagnoseOmdaaWebhookV2Signature(rawBody, fallback, secret),
  ]);
  if (primaryStatus === "valid") return { status: "valid", acceptedHeader: "X-Webhook-Signature", primaryStatus, fallbackStatus };
  if (fallbackStatus === "valid") return { status: "valid", acceptedHeader: "X-Omdaa-Signature", primaryStatus, fallbackStatus };
  const status = primaryStatus !== "signature_missing" ? primaryStatus : fallbackStatus;
  return { status, acceptedHeader: null, primaryStatus, fallbackStatus };
}

export async function omdaaWebhookV2PayloadFingerprint(rawBody: string | Uint8Array): Promise<string> {
  const bodyBytes = typeof rawBody === "string" ? new TextEncoder().encode(rawBody) : rawBody;
  const digest = await crypto.subtle.digest("SHA-256", bodyBytes);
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
  "chats.sync", "contacts.sync", "message.received", "webhook.test", "health.check",
]);

// Normalize only known legacy aliases; unknown event names remain rejected.
const LEGACY_EVENT_ALIASES: Record<string, string> = {
  "message:received": "message.received",
  "message:incoming": "message.incoming",
  "message:send": "message.sent",
  "message:sent": "message.sent",
  "message:delivered": "message.delivered",
  "message:read": "message.read",
  "session:open": "session.connected",
  "session:opened": "session.connected",
  "session:connected": "session.connected",
  "session:close": "session.disconnected",
  "session:closed": "session.disconnected",
  "session:disconnected": "session.disconnected",
  "group:created": "group.created",
  "group:updated": "group.updated",
};

export function normalizeOmdaaWebhookV2Event(event: string): string {
  const trimmed = event.trim().toLowerCase();
  return LEGACY_EVENT_ALIASES[trimmed] ?? trimmed;
}

export function isOmdaaIncomingMessageEvent(event: string): boolean {
  return event === "message.incoming" || event === "message.received";
}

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
  if (event) event = normalizeOmdaaWebhookV2Event(event);

  if (!event) {
    if (Array.isArray(body["chats"])) event = "chats.sync";
    else if (Array.isArray(body["contacts"])) event = "contacts.sync";
    else if (
      body["message"] === "This is a test webhook from Omdaa API" &&
      typeof body["note"] === "string" &&
      body["note"].includes("Test delivery does not require a connected WhatsApp session")
    ) event = "webhook.test";
    else if (
      body["message"] && typeof body["message"] === "object" &&
      !Array.isArray(body["message"]) && body["type"] === "received"
    ) event = "message.received";
    else {
      // Omdaa account-level lifecycle notifications may omit "event" and use
      // connection/state at the root alongside sessionId and lastDisconnect.
      const lifecycleState = body["connection"] ?? body["state"] ?? data["connection"] ?? data["state"];
      if (typeof lifecycleState === "string") {
        const normalizedState = lifecycleState.trim().toLowerCase();
        if (["open", "opened", "connected"].includes(normalizedState)) event = "session.connected";
        else if (["close", "closed", "disconnected"].includes(normalizedState)) event = "session.disconnected";
      }
    }
  }
  if (!SUPPORTED_EVENTS.has(event)) return null;

  const userId = typeof body["userId"] === "string" && body["userId"].trim()
    ? body["userId"] : null;
  // Some Omdaa lifecycle payloads expose the same provider session identifier
  // as "instance". Use it only as a fallback; the processor still requires an
  // exact match against tenant_whatsapp_sessions before routing any event.
  const sessionIdValue = body["sessionId"] ?? data["sessionId"] ?? body["instance"] ?? data["instance"];
  const sessionId = typeof sessionIdValue === "string" && sessionIdValue.trim()
    ? sessionIdValue.trim() : null;
  const timestamp = normalizeOmdaaWebhookV2Timestamp(body["timestamp"] ?? data["timestamp"]);

  return { event, timestamp, userId, sessionId, data, body };
}


/** Redacts credentials and bounds provider diagnostics before they reach logs or the UI. */
export function sanitizeOmdaaWebhookDiagnostic(message: string, secrets: string[] = []): string {
  let safe = message.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  for (const secret of secrets) {
    if (secret) safe = safe.split(secret).join("[redacted]");
  }
  safe = safe
    .replace(/Bearer\s+[^\s,;"']+/gi, "Bearer [redacted]")
    .replace(/(api[_-]?key|secret|token)(\s*[:=]\s*)[^\s,;"']+/gi, "$1$2[redacted]")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[provider URL]");
  return safe.slice(0, 240);
}

/** Registers the single account-wide Omdaa webhook used by all merchant sessions. */
export async function registerOmdaaWebhookV2(): Promise<void> {
  const apiKey = process.env["OMDAA_API_KEY"];
  const webhookUrl = process.env["OMDAA_WEBHOOK_URL"];
  const webhookSecret = process.env["OMDAA_WEBHOOK_SECRET"]?.trim();
  if (!apiKey) throw new Error("OMDAA_API_KEY is not configured");
  if (!webhookUrl) throw new Error("OMDAA_WEBHOOK_URL is not configured");
  if (!webhookSecret) throw new Error("OMDAA_WEBHOOK_SECRET is not configured");

  let parsedUrl: URL;
  try { parsedUrl = new URL(webhookUrl); }
  catch { throw new Error("OMDAA_WEBHOOK_URL is invalid"); }
  if (parsedUrl.protocol !== "https:") throw new Error("OMDAA_WEBHOOK_URL must use HTTPS");
  if (!parsedUrl.pathname.endsWith("/api/webhooks/omdaa-v2")) {
    throw new Error("OMDAA_WEBHOOK_URL must point to /api/webhooks/omdaa-v2");
  }

  const response = await fetch("https://omdaa.com/api/v1/webhooks/set", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      webhookUrl,
      secret: webhookSecret,
      events: [
        "message.incoming",
        "message.sent",
        "message.delivered",
        "message.read",
        "session.connected",
        "session.disconnected",
        "group.created",
        "group.updated",
      ],
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const responseText = await response.text().catch(() => "");
  let result: { success?: boolean; message?: string; error?: string; code?: string } | null = null;
  try { result = responseText ? JSON.parse(responseText) as typeof result : null; } catch { /* bounded diagnostic below */ }
  if (!response.ok || result?.success === false) {
    const providerMessage = typeof result?.message === "string" ? result.message
      : typeof result?.error === "string" ? result.error
      : typeof result?.code === "string" ? result.code
      : responseText;
    const safeMessage = sanitizeOmdaaWebhookDiagnostic(providerMessage || "", [apiKey, webhookSecret]);
    throw new Error(`Omdaa account webhook registration failed (HTTP ${response.status})${safeMessage ? `: ${safeMessage}` : ""}`);
  }
}

export type OmdaaWebhookV2PayloadDiagnostics = {
  rootType: string;
  rootKeys: string[];
  dataKeys: string[];
  eventName: string | null;
};

export function getOmdaaWebhookV2PayloadDiagnostics(value: unknown): OmdaaWebhookV2PayloadDiagnostics {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { rootType: value === null ? "null" : Array.isArray(value) ? "array" : typeof value, rootKeys: [], dataKeys: [], eventName: null };
  }
  const body = value as Record<string, unknown>;
  const data = body["data"];
  const event = body["event"];
  return {
    rootType: "object",
    rootKeys: Object.keys(body).sort().slice(0, 30),
    dataKeys: data && typeof data === "object" && !Array.isArray(data)
      ? Object.keys(data as Record<string, unknown>).sort().slice(0, 30)
      : [],
    eventName: typeof event === "string" && /^[a-z][a-z0-9_.-]{0,63}$/i.test(event) ? event : null,
  };
}
