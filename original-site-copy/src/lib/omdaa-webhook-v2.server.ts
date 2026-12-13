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

export type OmdaaWebhookV2SignatureStatus =
  | "valid"
  | "secret_missing"
  | "signature_missing"
  | "signature_format_invalid"
  | "signature_mismatch";

/** Returns a safe reason code only; never returns or logs the secret or signature. */
export async function diagnoseOmdaaWebhookV2Signature(
  rawBody: string,
  suppliedSignature: string | null,
  secret: string,
): Promise<OmdaaWebhookV2SignatureStatus> {
  if (!secret) return "secret_missing";
  if (!suppliedSignature?.trim()) return "signature_missing";
  const normalized = suppliedSignature.trim().replace(/^sha256=/i, "");
  if (!/^[0-9a-f]{64}$/i.test(normalized)) return "signature_format_invalid";
  const expected = await omdaaWebhookV2HmacHex(secret, rawBody);
  return safeEqualHex(normalized, expected) ? "valid" : "signature_mismatch";
}

export async function verifyOmdaaWebhookV2Signature(
  rawBody: string,
  suppliedSignature: string | null,
  secret: string,
): Promise<boolean> {
  return (await diagnoseOmdaaWebhookV2Signature(rawBody, suppliedSignature, secret)) === "valid";
}

/** Derives a per-session callback capability without exposing the account webhook secret. */
export async function omdaaWebhookV2SessionToken(secret: string, sessionId: string): Promise<string> {
  return omdaaWebhookV2HmacHex(secret, `omdaa-session-webhook-v1:${sessionId}`);
}

export async function verifyOmdaaWebhookV2SessionToken(
  suppliedToken: string | null,
  sessionId: string | null,
  secret: string,
): Promise<boolean> {
  if (!suppliedToken || !sessionId || !secret || !/^[A-Za-z0-9_-]{1,200}$/.test(sessionId)) return false;
  const expected = await omdaaWebhookV2SessionToken(secret, sessionId);
  return safeEqualHex(suppliedToken, expected);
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

/** Registers the account webhook, then reports per-session registration separately. */
export async function registerOmdaaWebhookV2(sessionId?: string): Promise<{
  sessionWebhookUrl: string | null;
  sessionRegistration: { attempted: boolean; ok: boolean; httpStatus: number | null; message: string };
}> {
  const apiKey = process.env["OMDAA_API_KEY"];
  const webhookUrl = process.env["OMDAA_WEBHOOK_URL"];
  const webhookSecret = process.env["OMDAA_WEBHOOK_SECRET"];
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

  // Omdaa's public docs describe this per-session route, but the live API currently
  // returns 404 for some accounts. Do not misreport account registration as failed:
  // return the two outcomes separately and require a verified sessionId for routing.
  if (!sessionId) {
    return { sessionWebhookUrl: null, sessionRegistration: {
      attempted: false, ok: false, httpStatus: null,
      message: "لم يتم تحديد جلسة لتسجيل Webhook الخاص بها",
    } };
  }

  const sessionUrl = new URL(webhookUrl);
  sessionUrl.searchParams.set("omdaa_session", sessionId);
  sessionUrl.searchParams.set("omdaa_token", await omdaaWebhookV2SessionToken(webhookSecret, sessionId));
  const sessionWebhookUrl = sessionUrl.toString();
  let sessionResponse: Response;
  try {
    sessionResponse = await fetch("https://omdaa.com/api/v1/webhooks", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        sessionId,
        url: sessionWebhookUrl,
        events: ["message:received", "message:send", "session:open", "session:close"],
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return { sessionWebhookUrl, sessionRegistration: {
      attempted: true, ok: false, httpStatus: null,
      message: "تعذر الوصول إلى مسار تسجيل Webhook الجلسة؛ يلزم ضبطه من لوحة Omdaa والتحقق من توقيع الطلبات.",
    } };
  }

  const sessionText = await sessionResponse.text().catch(() => "");
  let sessionResult: { success?: boolean; message?: string; error?: string; code?: string } | null = null;
  try { sessionResult = sessionText ? JSON.parse(sessionText) as typeof sessionResult : null; } catch { /* sanitized below */ }
  if (!sessionResponse.ok || sessionResult?.success === false) {
    const providerMessage = typeof sessionResult?.message === "string" ? sessionResult.message
      : typeof sessionResult?.error === "string" ? sessionResult.error
      : typeof sessionResult?.code === "string" ? sessionResult.code
      : sessionText;
    const safeMessage = sanitizeOmdaaWebhookDiagnostic(providerMessage || "", [apiKey, webhookSecret]);
    return { sessionWebhookUrl, sessionRegistration: {
      attempted: true, ok: false, httpStatus: sessionResponse.status,
      message: safeMessage || "رفض Omdaa تسجيل Webhook الجلسة",
    } };
  }
  return { sessionWebhookUrl, sessionRegistration: {
    attempted: true, ok: true, httpStatus: sessionResponse.status,
    message: "تم تسجيل Webhook الجلسة لدى Omdaa",
  } };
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
