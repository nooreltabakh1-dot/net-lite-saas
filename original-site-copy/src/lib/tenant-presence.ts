export const TENANT_ONLINE_WINDOW_MS = 6 * 60 * 1000;

export function isTenantOnline(lastSeenAt: string | null | undefined, now = Date.now()): boolean {
  if (!lastSeenAt) return false;

  const lastSeen = Date.parse(lastSeenAt);
  if (!Number.isFinite(lastSeen)) return false;

  const age = now - lastSeen;
  return age >= 0 && age <= TENANT_ONLINE_WINDOW_MS;
}

/** A fresh heartbeat only means online for a merchant that can currently use the app. */
export function isMerchantOnline(status: string, lastSeenAt: string | null | undefined, now = Date.now()): boolean {
  return (status === "active" || status === "trial") && isTenantOnline(lastSeenAt, now);
}
