/**
 * Registers the single account-wide Omdaa webhook that feeds the merchant bot.
 *
 * Omdaa keeps one webhook URL per account (`POST /api/v1/webhooks/set`), not
 * one per session, so this call covers every merchant session at once. It is
 * idempotent: calling it again replaces the same configuration, which is why
 * the connect flow can call it every time a merchant connects a number.
 */

const OMDAA = "https://omdaa.com/api/v1";
const WEBHOOK_PATH = "/api/webhooks/omdaa";

/** Events the receiver understands. Others would only add delivery noise. */
const WEBHOOK_EVENTS = [
  "message.incoming",
  "message.sent",
  "session.connected",
  "session.disconnected",
] as const;

export type WebhookRegistrationResult =
  | { registered: true }
  | { registered: false; reason: string };

/** Redacts anything credential-shaped before a provider message is logged. */
function safeMessage(value: string, secrets: string[]): string {
  let safe = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  for (const secret of secrets) {
    if (secret) safe = safe.split(secret).join("[redacted]");
  }
  return safe
    .replace(/Bearer\s+[^\s,;"']+/gi, "Bearer [redacted]")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[provider URL]")
    .slice(0, 200);
}

/**
 * Points the account webhook at this deployment. Never throws: a failure here
 * must not break a merchant's connect flow, and it is reported to the caller
 * so the caller can log a reason code.
 */
export async function registerOmdaaAccountWebhook(): Promise<WebhookRegistrationResult> {
  const apiKey = process.env["OMDAA_API_KEY"];
  const webhookUrl = process.env["OMDAA_WEBHOOK_URL"];
  const secret = process.env["OMDAA_WEBHOOK_SECRET"]?.trim();
  if (!apiKey) return { registered: false, reason: "api_key_missing" };
  if (!webhookUrl || !secret) return { registered: false, reason: "webhook_config_missing" };

  let parsed: URL;
  try {
    parsed = new URL(webhookUrl);
  } catch {
    return { registered: false, reason: "webhook_url_invalid" };
  }
  if (parsed.protocol !== "https:") return { registered: false, reason: "webhook_url_not_https" };
  if (!parsed.pathname.endsWith(WEBHOOK_PATH)) return { registered: false, reason: "webhook_url_wrong_path" };

  try {
    const response = await fetch(`${OMDAA}/webhooks/set`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ webhookUrl, secret, events: [...WEBHOOK_EVENTS] }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      console.error(
        "[Omdaa webhook] registration rejected",
        response.status,
        safeMessage(text, [apiKey, secret]),
      );
      return { registered: false, reason: `provider_status_${response.status}` };
    }
    return { registered: true };
  } catch (error) {
    console.error(
      "[Omdaa webhook] registration failed",
      safeMessage(error instanceof Error ? error.message : "unknown", [apiKey, secret]),
    );
    return { registered: false, reason: "request_failed" };
  }
}
