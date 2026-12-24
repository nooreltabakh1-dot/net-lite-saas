/**
 * What the customer sees while the bot is thinking.
 *
 * One call on the merchant's own WhatsApp session: the typing indicator, which
 * Omdaa accepts at POST /messages/typing with { sessionId, jid }. It is best
 * effort and it is switched from the platform settings row, because an
 * indicator must never delay, block or change the reply itself.
 *
 * The read receipt is not offered: the documentation lists /messages/read, but
 * the live API answers 404 "Cannot POST /api/v1/messages/read" for it, so the
 * bot does not call it.
 */

export const PRESENCE_TIMEOUT_MS = 2_000;
/** A second indicator only when the reply has taken longer than this. */
export const TYPING_REFRESH_MS = 8_000;

export type PresenceSettings = { typing: boolean };

/** Reads the switch; a missing column or row leaves typing off. */
export function readPresenceSettings(row: { send_typing?: unknown } | null | undefined): PresenceSettings {
  return { typing: row?.send_typing === true };
}

/** The JID Omdaa expects for a customer number already stored in the 20… form. */
export function typingJid(number: string): string {
  const raw = String(number ?? "").trim();
  // A chat id is already the thing the endpoint wants: rebuilding it from its
  // digits would turn a linked-identity chat into a phone that may not exist.
  if (raw.includes("@")) return raw;
  const digits = raw.replace(/[^\d]/g, "");
  return digits ? `${digits}@s.whatsapp.net` : "";
}

type FetchLike = (
  input: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; text?: () => Promise<string> }>;

export type TypingDeps = {
  apiKey: string;
  sessionId: string;
  customer: string;
  baseUrl?: string;
  fetchImpl?: FetchLike;
  /** Called once with the first failure, so a dead endpoint does not flood the log. */
  onFailure?: (detail: string) => void;
};

/** Shows the typing indicator. Best effort; never throws, never blocks the reply. */
export async function showTyping(deps: TypingDeps): Promise<boolean> {
  const jid = typingJid(deps.customer);
  if (!deps.apiKey || !deps.sessionId || !jid) return false;
  const base = deps.baseUrl ?? "https://omdaa.com/api/v1";
  const doFetch: FetchLike = deps.fetchImpl ?? (fetch as unknown as FetchLike);
  try {
    const response = await doFetch(`${base}/messages/typing`, {
      method: "POST",
      headers: { Authorization: `Bearer ${deps.apiKey}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ sessionId: deps.sessionId, jid }),
      signal: AbortSignal.timeout(PRESENCE_TIMEOUT_MS),
    });
    if (response.ok) return true;
    const body = response.text ? await response.text().catch(() => "") : "";
    deps.onFailure?.(`status_${response.status}${body ? `: ${body.replace(/\s+/g, " ").trim().slice(0, 120)}` : ""}`);
    return false;
  } catch (error) {
    deps.onFailure?.(error instanceof Error ? error.name : "unknown");
    return false;
  }
}
