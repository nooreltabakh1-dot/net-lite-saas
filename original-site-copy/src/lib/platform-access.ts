import { supabase } from "@/integrations/supabase/client";
import { isNetworkUnavailable, readOfflineAppState } from "@/lib/offline-app-state";

type OwnerCache = { value: boolean; expiresAt: number };

// Cache by authenticated user, never as one shared boolean: the same server
// process may handle requests for different tenants/users.
const ownerCache = new Map<string, OwnerCache>();
const ownerRequests = new Map<string, Promise<boolean>>();

type OwnerVerdict = { role: boolean; verified: boolean };

// The authenticated layout asks two owner questions on every navigation:
// has_role(user, 'owner') and is_owner(). Both used to be awaited one after the
// other before any page request could start, so every navigation paid two
// round trips for one fact. They now share one cached round trip.
const OWNER_VERDICT_FRESH_MS = 60_000;
const ownerVerdictCache = new Map<string, { value: OwnerVerdict; expiresAt: number }>();
const ownerVerdictRequests = new Map<string, Promise<OwnerVerdict>>();

export async function refreshPlatformOwnerAccess(userId: string): Promise<void> {
  const pending = ownerRequests.get(userId);
  if (pending) await pending.catch(() => false);
  ownerCache.delete(userId);
  ownerVerdictCache.delete(userId);
}

/** One cached round trip answers both owner checks the layout gates on. */
export async function getPlatformOwnerVerdict(userId: string): Promise<OwnerVerdict> {
  const cached = ownerVerdictCache.get(userId);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const pending = ownerVerdictRequests.get(userId);
  if (pending) return pending;

  const request = (async () => {
    const [roleResult, ownerResult] = await Promise.all([
      supabase.rpc("has_role", { _user_id: userId, _role: "owner" }),
      supabase.rpc("is_owner"),
    ]);
    if (roleResult.error) throw roleResult.error;
    if (ownerResult.error) throw ownerResult.error;
    const value: OwnerVerdict = {
      role: roleResult.data === true,
      verified: ownerResult.data === true,
    };
    const expiresAt = Date.now() + OWNER_VERDICT_FRESH_MS;
    ownerVerdictCache.set(userId, { value, expiresAt });
    ownerCache.set(userId, { value: value.role && value.verified, expiresAt });
    return value;
  })();

  ownerVerdictRequests.set(userId, request);
  try {
    return await request;
  } finally {
    if (ownerVerdictRequests.get(userId) === request) ownerVerdictRequests.delete(userId);
  }
}

export async function isPlatformOwner(): Promise<boolean> {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  const userId = sessionData.session?.user.id;
  if (!userId) return false;

  const cached = ownerCache.get(userId);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const pending = ownerRequests.get(userId);
  if (pending) return pending;

  const request = (async () => {
    try {
      const { data, error } = await supabase.rpc("is_owner");
      if (error) throw error;
      const value = data === true;
      ownerCache.set(userId, { value, expiresAt: Date.now() + 15_000 });
      return value;
    } catch (error) {
      const offline = typeof navigator !== "undefined" && !navigator.onLine;
      const local = readOfflineAppState(userId);
      if (local?.isPlatformOwner !== undefined && (offline || isNetworkUnavailable(error))) {
        ownerCache.set(userId, { value: local.isPlatformOwner, expiresAt: Date.now() + 15_000 });
        return local.isPlatformOwner;
      }
      throw error;
    }
  })();

  ownerRequests.set(userId, request);
  try {
    return await request;
  } finally {
    if (ownerRequests.get(userId) === request) ownerRequests.delete(userId);
  }
}

/**
 * Resolve the owner's legacy tenant before running merchant-facing admin
 * queries. A missing owner tenant is a configuration error: fail closed
 * rather than accidentally counting or exposing the owner's tenant as a merchant.
 */
export async function getPlatformOwnerTenantId(): Promise<string> {
  const { data, error } = await supabase.rpc("platform_owner_tenant_id");
  if (error) throw error;
  if (typeof data !== "string" || data.trim().length === 0) {
    throw new Error("تعذر تحديد مساحة مالك المنصة. أوقفنا تحميل بيانات التجار لحماية فصل حساب المالك.");
  }
  return data;
}

/**
 * Application IDs belonging to the dedicated platform test tenant.
 * The mapping is stored in the owner-only release settings row; lookup
 * failures are fatal so test-account applications are never counted by guess.
 */
export async function getPlatformExcludedApplicationIds(): Promise<string[]> {
  const { data, error } = await (supabase as any).from("platform_release_settings")
    .select("test_application_id").eq("id", true).maybeSingle();
  if (error) throw error;
  const id = data?.test_application_id;
  return typeof id === "string" && id.trim() ? [id] : [];
}

/**
 * IDs that must never be presented as ordinary merchants in platform
 * administration: the platform owner's legacy tenant and the owner-selected
 * dedicated test tenant. Fail closed if either authoritative lookup fails.
 */
// The owner tenant and the dedicated test tenant change only when the owner
// edits release settings, but every owner page read them before its own query.
// Holding them for five minutes removes one round trip from every page open.
const EXCLUDED_TENANT_IDS_FRESH_MS = 5 * 60_000;
let excludedTenantIdsCache: { value: string[]; expiresAt: number } | null = null;
let excludedTenantIdsRequest: Promise<string[]> | null = null;

async function loadPlatformExcludedTenantIds(): Promise<string[]> {
  const [owner, settings] = await Promise.all([
    supabase.rpc("platform_owner_tenant_id"),
    (supabase as any).from("platform_release_settings")
      .select("test_tenant_id")
      .eq("id", true)
      .maybeSingle(),
  ]);
  if (owner.error) throw owner.error;
  if (settings.error) throw settings.error;
  if (typeof owner.data !== "string" || !owner.data.trim()) {
    throw new Error("تعذر تحديد مساحة مالك المنصة. أوقفنا تحميل بيانات التجار لحماية فصل الحسابات.");
  }
  const ids = [owner.data, settings.data?.test_tenant_id]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0);
  return [...new Set(ids)];
}

export async function getPlatformExcludedTenantIds(): Promise<string[]> {
  if (excludedTenantIdsCache && excludedTenantIdsCache.expiresAt > Date.now()) {
    return excludedTenantIdsCache.value;
  }
  if (excludedTenantIdsRequest) return excludedTenantIdsRequest;

  const request = loadPlatformExcludedTenantIds().then((value) => {
    excludedTenantIdsCache = { value, expiresAt: Date.now() + EXCLUDED_TENANT_IDS_FRESH_MS };
    return value;
  });
  excludedTenantIdsRequest = request;
  try {
    return await request;
  } finally {
    if (excludedTenantIdsRequest === request) excludedTenantIdsRequest = null;
  }
}

/** Drop the cached exclusions after the owner changes the test tenant. */
export function resetPlatformExcludedTenantIds(): void {
  excludedTenantIdsCache = null;
  excludedTenantIdsRequest = null;
}
