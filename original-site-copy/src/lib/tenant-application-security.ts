export const TURNSTILE_SITE_KEY = "0x4AAAAAAGuivF125nJ5VPYp";
export const TURNSTILE_ACTION = "tenant_application";
export const APPLICATION_RATE_LIMIT_MAX_ATTEMPTS = 5;
export const APPLICATION_RATE_LIMIT_WINDOW_MS = 15 * 60_000;

export type TurnstileVerification = {
  success?: boolean;
  hostname?: string;
  action?: string;
};

export async function fingerprintClientIp(ip: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(ip));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function isTurnstileVerificationAccepted(
  verification: TurnstileVerification,
  expectedHostname: string,
): boolean {
  return verification.success === true
    && verification.hostname?.toLowerCase() === expectedHostname.toLowerCase()
    && verification.action === TURNSTILE_ACTION;
}
