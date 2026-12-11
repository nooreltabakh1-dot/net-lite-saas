export const TENANT_ONLINE_WINDOW_MS = 2 * 60 * 1000;

export function isTenantOnline(lastSeenAt: string | null | undefined, now = Date.now()): boolean {
  if (!lastSeenAt) return false;

  const lastSeen = Date.parse(lastSeenAt);
  if (!Number.isFinite(lastSeen)) return false;

  const age = now - lastSeen;
  return age >= 0 && age <= TENANT_ONLINE_WINDOW_MS;
}
