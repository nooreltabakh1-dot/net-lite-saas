const STORAGE_KEY = "nl-offline-app-state-v1";

type OfflineAppState = {
  userId: string;
  isPlatformOwner?: boolean;
  isTenantAdmin?: boolean;
  tenantStatus?: string | null;
};

function readAll(): Record<string, OfflineAppState> {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value ? JSON.parse(value) as Record<string, OfflineAppState> : {};
  } catch {
    return {};
  }
}

export function readOfflineAppState(userId: string): OfflineAppState | null {
  if (typeof localStorage === "undefined" || !userId) return null;
  const value = readAll()[userId];
  return value?.userId === userId ? value : null;
}

export function writeOfflineAppState(userId: string, patch: Partial<Omit<OfflineAppState, "userId">>): void {
  if (typeof localStorage === "undefined" || !userId) return;
  const all = readAll();
  all[userId] = { ...all[userId], ...patch, userId };
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(all)); } catch { /* Best-effort UI metadata only. */ }
}

export function clearOfflineAppState(userId?: string): void {
  if (typeof localStorage === "undefined") return;
  if (!userId) { localStorage.removeItem(STORAGE_KEY); return; }
  const all = readAll();
  delete all[userId];
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(all)); } catch { /* Best-effort cleanup. */ }
}

export function isNetworkUnavailable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /failed to fetch|networkerror|network request|load failed|fetch failed|timeout|offline/i.test(message);
}
