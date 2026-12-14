export type MerchantNavigationDiagnostic = {
  at: string;
  stage: string;
  details?: string;
};

const STORAGE_KEY = "net-lite-merchant-navigation-diagnostic-v1";

function readEvents(): MerchantNavigationDiagnostic[] {
  if (typeof window === "undefined") return [];
  try {
    const value = sessionStorage.getItem(STORAGE_KEY);
    const parsed = value ? JSON.parse(value) : [];
    return Array.isArray(parsed) ? parsed.slice(-20) : [];
  } catch {
    return [];
  }
}

export function describeMerchantNavigationError(error: unknown): string {
  if (error instanceof Response) return `HTTP ${error.status}${error.statusText ? ` ${error.statusText}` : ""}`;
  if (error instanceof Error) return error.message || error.name;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error)?.slice(0, 1500) ?? String(error);
  } catch {
    return String(error);
  }
}

export function recordMerchantNavigationStage(stage: string, details?: string) {
  if (typeof window === "undefined") return;
  const events = readEvents();
  events.push({ at: new Date().toISOString(), stage, ...(details ? { details } : {}) });
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(events.slice(-20)));
  } catch {
    // Diagnostics must never block navigation if browser storage is unavailable.
  }
  console.info("[Merchant navigation diagnostic]", stage, details ?? "");
}

export function beginMerchantNavigationDiagnostic(tenantId: string) {
  if (typeof window !== "undefined") {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Continue with console diagnostics if session storage is unavailable.
    }
  }
  recordMerchantNavigationStage("card_click_received", `tenantId=${tenantId}`);
}

export function getMerchantNavigationDiagnostics(): MerchantNavigationDiagnostic[] {
  return readEvents();
}
