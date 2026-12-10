/** Omdaa inbound webhook helpers — https://omdaa.net/en/docs/webhooks */

const OMDAA = "https://omdaa.com/api/v1";

export const OMDAA_INCOMING_EVENTS = [
  "message.incoming",
  "message.received",
  "message:received",
] as const;

export const OMDAA_SESSION_EVENTS = [
  "session.connected",
  "session.disconnected",
  "session:open",
  "session:close",
] as const;

export function normalizeOmdaaEventName(event: string): string {
  return event.trim().toLowerCase().replace(/:/g, ".");
}

export function isOmdaaIncomingMessageEvent(eventName: string): boolean {
  const n = normalizeOmdaaEventName(eventName);
  return n === "message.incoming" || n === "message.received";
}

export function isOmdaaSessionLifecycleEvent(eventName: string): boolean {
  const n = normalizeOmdaaEventName(eventName);
  return (
    n === "session.connected" ||
    n === "session.disconnected" ||
    n === "session.open" ||
    n === "session.close"
  );
}

export function isOmdaaSessionConnected(eventName: string): boolean {
  const n = normalizeOmdaaEventName(eventName);
  return n === "session.connected" || n === "session.open";
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** HMAC-SHA256 hex digest of raw UTF-8 body (Web Crypto, Workers-compatible). */
export async function omdaaWebhookHmacHex(secret: string, rawBody: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Verifies X-Webhook-Signature per Omdaa docs (`sha256=<hmac_hex>` on raw body).
 * Also accepts bare hex and X-Omdaa-Signature for older samples.
 */
export async function verifyOmdaaWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
): Promise<boolean> {
  const header = (signatureHeader ?? "").trim();
  if (!header || !secret) return false;
  const hex = await omdaaWebhookHmacHex(secret, rawBody);
  const expectedPrefixed = `sha256=${hex}`;
  if (timingSafeEqualStrings(header, expectedPrefixed)) return true;
  const headerHex = header.replace(/^sha256=/i, "");
  if (timingSafeEqualStrings(headerHex, hex)) return true;
  return false;
}

/** Verify every supplied Omdaa signature header; providers may send both variants. */
export async function verifyOmdaaWebhookSignatures(
  rawBody: string,
  signatureHeaders: Array<string | null>,
  secret: string,
): Promise<boolean> {
  for (const header of signatureHeaders) {
    if (await verifyOmdaaWebhookSignature(rawBody, header, secret)) return true;
  }
  return false;
}

/** Optional replay guard when Omdaa sends X-Webhook-Timestamp (Unix seconds). */
export function isOmdaaWebhookTimestampFresh(
  timestampHeader: string | null,
  maxSkewSeconds = 300,
  nowMs = Date.now(),
): boolean {
  if (!timestampHeader?.trim()) return true;
  const ts = Number(timestampHeader.trim());
  if (!Number.isFinite(ts)) return false;
  return Math.abs(nowMs / 1000 - ts) <= maxSkewSeconds;
}

export type ParsedOmdaaWebhook = {
  eventName: string;
  data: Record<string, unknown>;
  sessionId: string;
  rootSessionId: string;
};

export function parseOmdaaWebhookPayload(event: unknown): ParsedOmdaaWebhook {
  const root = event && typeof event === "object" ? (event as Record<string, unknown>) : {};
  const eventName = typeof root["event"] === "string" ? root["event"] : "";
  const data =
    root["data"] && typeof root["data"] === "object" ? (root["data"] as Record<string, unknown>) : {};
  const rootSessionId = typeof root["sessionId"] === "string" ? root["sessionId"] : "";
  const nestedSessionId = typeof data["sessionId"] === "string" ? data["sessionId"] : "";
  return {
    eventName,
    data,
    sessionId: nestedSessionId || rootSessionId,
    rootSessionId,
  };
}

export function extractOmdaaMessageText(data: Record<string, unknown>): string {
  if (typeof data["body"] === "string") return data["body"];
  if (typeof data["message"] === "string") return data["message"];
  if (typeof data["text"] === "string") return data["text"];
  const content = data["content"];
  if (content && typeof content === "object") {
    const text = (content as Record<string, unknown>)["text"];
    if (typeof text === "string") return text;
  }
  const nested = data["message"];
  if (nested && typeof nested === "object") {
    const body = (nested as Record<string, unknown>)["body"];
    if (typeof body === "string") return body;
  }
  return "";
}

export function extractOmdaaFromJid(data: Record<string, unknown>): string {
  const raw =
    (typeof data["remoteJid"] === "string" && data["remoteJid"]) ||
    (typeof data["from"] === "string" && data["from"]) ||
    "";
  return raw.split("@")[0] || raw;
}

/** Omdaa uses `chat` / `conversation` for text; reject media and groups. */
export function isOmdaaIncomingTextMessage(data: Record<string, unknown>, fromRaw: string): boolean {
  if (data["fromMe"] === true) return false;
  if (fromRaw.includes("@g.us") || fromRaw.includes("@broadcast")) return false;
  const type = data["type"];
  if (type == null || type === "") return true;
  const t = String(type).toLowerCase();
  return t === "text" || t === "chat" || t === "conversation";
}

async function omdaaApiCall(path: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; body: unknown }> {
  const key = process.env["OMDAA_API_KEY"];
  if (!key) throw new Error("OMDAA_API_KEY missing");
  const res = await fetch(`${OMDAA}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  const body = await res.json().catch(() => null);
  const success = res.ok && !(body && typeof body === "object" && (body as { success?: boolean }).success === false);
  return { ok: success, status: res.status, body };
}

/**
 * Registers webhook URL + secret with Omdaa (per-session first, then account-level fallbacks).
 * See https://omdaa.net/en/docs/webhooks and API quick reference for alternate payload shapes.
 */
export async function registerOmdaaWebhook(sessionId: string): Promise<void> {
  const webhookUrl = process.env["OMDAA_WEBHOOK_URL"];
  const webhookSecret = process.env["OMDAA_WEBHOOK_SECRET"];
  if (!webhookUrl) return;

  const incoming = [...OMDAA_INCOMING_EVENTS];
  const sessions = [...OMDAA_SESSION_EVENTS];
  const allEvents = [...incoming, ...sessions];

  const attempts: { label: string; path: string; body: Record<string, unknown> }[] = [
    {
      label: "per-session /webhooks",
      path: "/webhooks",
      body: {
        sessionId,
        url: webhookUrl,
        webhookUrl,
        events: allEvents,
        ...(webhookSecret ? { secret: webhookSecret } : {}),
      },
    },
    {
      label: "account /webhooks/set",
      path: "/webhooks/set",
      body: {
        webhookUrl,
        url: webhookUrl,
        events: ["message.incoming", "message.received", "session.connected", "session.disconnected"],
        ...(webhookSecret ? { secret: webhookSecret } : {}),
      },
    },
    {
      label: "account /webhooks enabled",
      path: "/webhooks",
      body: {
        url: webhookUrl,
        events: ["message.received", "message.incoming", "session.connected", "session.disconnected"],
        enabled: true,
        ...(webhookSecret ? { secret: webhookSecret } : {}),
      },
    },
  ];

  const errors: string[] = [];
  for (const attempt of attempts) {
    try {
      const result = await omdaaApiCall(attempt.path, {
        method: "POST",
        body: JSON.stringify(attempt.body),
      });
      if (result.ok) {
        console.info("[Omdaa webhook] registered", { via: attempt.label, sessionId: sessionId.slice(0, 8) });
        return;
      }
      errors.push(`${attempt.label}: HTTP ${result.status}`);
    } catch (error) {
      errors.push(`${attempt.label}: ${error instanceof Error ? error.message : "unknown"}`);
    }
  }
  throw new Error(errors.join("; ") || "Omdaa webhook registration failed");
}