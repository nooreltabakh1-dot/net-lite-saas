import { supabase } from "@/integrations/supabase/client";
import { resolveCurrentTenantId } from "@/lib/tenant-context";

export type OfflineCustomerScope = {
  userId: string;
  tenantId: string;
  scopeKey: string;
};

type EncryptedSnapshot = {
  scopeKey: string;
  userId: string;
  tenantId: string;
  savedAt: string;
  iv: string;
  ciphertext: string;
};

type ProtectionRecord = {
  scopeKey: string;
  salt: string;
  verifierIv: string;
  verifierCiphertext: string;
};

type ActiveScope = { userId: string; tenantId: string };

export type OfflineCustomerMutationRecord = {
  id: string;
  scopeKey: string;
  userId: string;
  tenantId: string;
  customerId: string;
  expectedUpdatedAt: string;
  kind: "update" | "archive" | "restore" | "delete";
  state: "pending" | "conflict";
  conflictReason?: string;
  createdAt: string;
  iv: string;
  ciphertext: string;
};

const DB_NAME = "net-lite-offline-v1";
const DB_VERSION = 3;
const SNAPSHOTS = "customer-snapshots";
const ACTIVE_SCOPES = "active-scopes";
const PROTECTION = "protection";
const MUTATIONS = "customer-mutations";
const VERIFIER = "net-lite-offline-protection-check-v1";
const PBKDF2_ITERATIONS = 310_000;
const unlockedKeys = new Map<string, CryptoKey>();

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable"));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SNAPSHOTS)) db.createObjectStore(SNAPSHOTS, { keyPath: "scopeKey" });
      if (!db.objectStoreNames.contains(ACTIVE_SCOPES)) db.createObjectStore(ACTIVE_SCOPES, { keyPath: "userId" });
      if (!db.objectStoreNames.contains(PROTECTION)) db.createObjectStore(PROTECTION, { keyPath: "scopeKey" });
      if (!db.objectStoreNames.contains(MUTATIONS)) db.createObjectStore(MUTATIONS, { keyPath: "id" });
      // Version 1 stored customer rows in plaintext. Never migrate those records.
      if (event.oldVersion > 0 && event.oldVersion < 2 && db.objectStoreNames.contains(SNAPSHOTS)) {
        request.transaction?.objectStore(SNAPSHOTS).clear();
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open offline database"));
  });
}

function makeScopeKey(userId: string, tenantId: string) {
  return `${userId}:${tenantId}`;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

async function deriveKey(pin: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function readRecord<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
  const db = await openOfflineDb();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const request = db.transaction(store, "readonly").objectStore(store).get(key);
      request.onsuccess = () => resolve(request.result as T | undefined);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function writeRecord(store: string, value: unknown): Promise<void> {
  const db = await openOfflineDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    if (store === MUTATIONS && typeof window !== "undefined") window.dispatchEvent(new Event("nl:offline-queue-updated"));
  } finally {
    db.close();
  }
}

async function readActiveScope(userId: string): Promise<OfflineCustomerScope | null> {
  try {
    const row = await readRecord<ActiveScope>(ACTIVE_SCOPES, userId);
    if (!row?.tenantId) return null;
    return { userId, tenantId: row.tenantId, scopeKey: makeScopeKey(userId, row.tenantId) };
  } catch {
    return null;
  }
}

// Cache the resolved scope for the active login session. Section switches and
// auth identity changes explicitly invalidate it; concurrent callers still share
// the same in-flight resolution.
let cached: OfflineCustomerScope | null = null;
let scopeResolutionInFlight: Promise<OfflineCustomerScope | null> | null = null;
let scopeGeneration = 0;

export function invalidateOfflineCustomerScopeResolution(): void {
  scopeGeneration += 1;
  cached = null;
  scopeResolutionInFlight = null;
}

let authListenerRegistered = false;

function ensureOfflineCustomerScopeAuthListener(): void {
  if (authListenerRegistered) return;
  try {
    const auth = supabase.auth;
    if (typeof auth.onAuthStateChange !== "function") return;
    auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") {
        invalidateOfflineCustomerScopeResolution();
      }
    });
    authListenerRegistered = true;
  } catch {
    // Keep module import side-effect free in test/SSR environments where the
    // Supabase client is not configured yet. The next resolution retries.
  }
}

export function resolveOfflineCustomerScope(): Promise<OfflineCustomerScope | null> {
  ensureOfflineCustomerScopeAuthListener();
  if (cached) return Promise.resolve(cached);
  if (scopeResolutionInFlight) return scopeResolutionInFlight;

  const requestGeneration = scopeGeneration;
  const request = (async (): Promise<OfflineCustomerScope | null> => {
    try {
      const { data, error } = await supabase.auth.getSession();
      const userId = data.session?.user.id;
      if (error || !userId) return null;

      if (typeof navigator !== "undefined" && navigator.onLine) {
        try {
          const tenantId = await resolveCurrentTenantId();
          if (typeof tenantId === "string" && tenantId) {
            await writeRecord(ACTIVE_SCOPES, { userId, tenantId } satisfies ActiveScope);
            const resolved = { userId, tenantId, scopeKey: makeScopeKey(userId, tenantId) };
            if (requestGeneration === scopeGeneration) cached = resolved;
            return resolved;
          }
        } catch {
          // Use only the signed-in user's last known tenant scope during a network interruption.
        }
      }
      const activeScope = await readActiveScope(userId);
      if (requestGeneration === scopeGeneration) cached = activeScope;
      return activeScope;
    } catch {
      return null;
    }
  })();

  scopeResolutionInFlight = request;
  void request.finally(() => {
    if (scopeResolutionInFlight === request) scopeResolutionInFlight = null;
  });
  return request;
}

export async function hasOfflineProtection(scope: OfflineCustomerScope): Promise<boolean> {
  return !!(await readRecord<ProtectionRecord>(PROTECTION, scope.scopeKey));
}

export async function disableOfflineProtection(scope: OfflineCustomerScope): Promise<void> {
  const db = await openOfflineDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([SNAPSHOTS, PROTECTION, MUTATIONS], "readwrite");
      const mutationStore = tx.objectStore(MUTATIONS);
      const request = mutationStore.getAll();
      request.onsuccess = () => {
        const queued = (request.result as OfflineCustomerMutationRecord[])
          .some((item) => item.scopeKey === scope.scopeKey && item.userId === scope.userId && item.tenantId === scope.tenantId);
        if (queued) {
          tx.abort();
          reject(new Error("لا يمكن إيقاف التشفير وهناك عمليات تنتظر المزامنة. اتصل بالإنترنت حتى تكتمل المزامنة أولاً."));
          return;
        }
        tx.objectStore(SNAPSHOTS).delete(scope.scopeKey);
        tx.objectStore(PROTECTION).delete(scope.scopeKey);
      };
      request.onerror = () => reject(request.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("تعذر إيقاف حماية البيانات"));
    });
    unlockedKeys.delete(scope.scopeKey);
  } finally {
    db.close();
  }
}

export async function createOfflineProtection(scope: OfflineCustomerScope, pin: string): Promise<void> {
  if (pin.length < 8) throw new Error("رمز الحماية يجب ألا يقل عن 8 أحرف أو أرقام");
  if (await hasOfflineProtection(scope)) throw new Error("تم إعداد رمز حماية لهذا الحساب بالفعل");
  const salt = randomBytes(16);
  const key = await deriveKey(pin, salt);
  const iv = randomBytes(12);
  const verifierCiphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(VERIFIER));
  const record: ProtectionRecord = {
    scopeKey: scope.scopeKey,
    salt: toBase64(salt),
    verifierIv: toBase64(iv),
    verifierCiphertext: toBase64(new Uint8Array(verifierCiphertext)),
  };
  await writeRecord(PROTECTION, record);
  unlockedKeys.set(scope.scopeKey, key);
}

export async function unlockOfflineProtection(scope: OfflineCustomerScope, pin: string): Promise<void> {
  const record = await readRecord<ProtectionRecord>(PROTECTION, scope.scopeKey);
  if (!record) throw new Error("لم يتم إعداد رمز حماية لهذا الحساب بعد");
  const key = await deriveKey(pin, fromBase64(record.salt));
  try {
    const clear = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64(record.verifierIv) },
      key,
      fromBase64(record.verifierCiphertext),
    );
    if (new TextDecoder().decode(clear) !== VERIFIER) throw new Error("رمز الحماية غير صحيح");
  } catch {
    throw new Error("رمز الحماية غير صحيح");
  }
  unlockedKeys.set(scope.scopeKey, key);
}

export function lockOfflineProtection(scopeKey?: string): void {
  if (scopeKey) unlockedKeys.delete(scopeKey);
  else unlockedKeys.clear();
}


async function encryptMutationPayload(key: CryptoKey, payload: Record<string, unknown>) {
  const iv = randomBytes(12);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(JSON.stringify(payload)),
  );
  return { iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(ciphertext)) };
}

export async function enqueueOfflineCustomerMutation(
  scope: OfflineCustomerScope,
  mutation: {
    customerId: string;
    expectedUpdatedAt: string;
    kind: "update" | "archive" | "restore" | "delete";
    payload: Record<string, unknown>;
  },
): Promise<void> {
  const key = unlockedKeys.get(scope.scopeKey);
  if (!key) throw new Error("افتح حماية البيانات المحلية أولاً");

  const payloadJson = JSON.stringify(mutation.payload);
  if (new TextEncoder().encode(payloadJson).byteLength > 32 * 1024) {
    throw new Error("حجم التعديل أكبر من الحد المسموح للحفظ دون اتصال");
  }

  const encrypted = await encryptMutationPayload(key, mutation.payload);
  const record: OfflineCustomerMutationRecord = {
    id: crypto.randomUUID(),
    scopeKey: scope.scopeKey,
    userId: scope.userId,
    tenantId: scope.tenantId,
    customerId: mutation.customerId,
    expectedUpdatedAt: mutation.expectedUpdatedAt,
    kind: mutation.kind,
    state: "pending",
    createdAt: new Date().toISOString(),
    ...encrypted,
  };

  // Enforce per-account limits inside one read/write transaction. This also
  // prevents rapid repeated taps from racing separate count-then-insert calls.
  const db = await openOfflineDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(MUTATIONS, "readwrite");
      const store = tx.objectStore(MUTATIONS);
      const request = store.getAll();
      request.onsuccess = () => {
        const scoped = (request.result as OfflineCustomerMutationRecord[]).filter(
          (item) => item.scopeKey === scope.scopeKey
            && item.userId === scope.userId
            && item.tenantId === scope.tenantId,
        );
        if (scoped.some((item) => item.customerId === mutation.customerId)) {
          tx.abort();
          reject(new Error("لدى هذا العميل عملية محفوظة تنتظر المزامنة بالفعل. اتصل بالإنترنت أولاً."));
          return;
        }
        if (scoped.length >= 100) {
          tx.abort();
          reject(new Error("وصلت قائمة العمليات دون اتصال إلى 100 عملية. اتصل بالإنترنت لمزامنتها قبل إضافة عمليات جديدة."));
          return;
        }
        store.put(record);
      };
      request.onerror = () => reject(request.error ?? new Error("تعذر فحص قائمة العمليات المحلية"));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("تعذر حفظ العملية المحلية"));
      tx.onabort = () => reject(tx.error ?? new Error("تم إيقاف حفظ العملية المحلية"));
    });
    if (typeof window !== "undefined") window.dispatchEvent(new Event("nl:offline-queue-updated"));
  } finally {
    db.close();
  }
}


export async function queueOfflineCustomerMutation(
  scope: OfflineCustomerScope,
  mutation: {
    customerId: string;
    kind: "update" | "archive" | "restore" | "delete";
    payload: Record<string, unknown>;
  },
): Promise<{ queuedOffline: true }> {
  const pending = await readOfflineCustomerMutations(scope);
  if (pending.some((item) => item.customerId === mutation.customerId)) {
    throw new Error("لدى هذا العميل عملية محفوظة تنتظر المزامنة بالفعل. اتصل بالإنترنت أولاً.");
  }

  const rows = await loadOfflineCustomers<Array<Record<string, unknown> & { id: string; updated_at: string }>>(scope);
  if (!rows) throw new Error("لا توجد نسخة محلية مشفرة من بيانات العملاء. اتصل بالإنترنت وحمّل القائمة أولاً.");
  const current = rows.find((row) => row.id === mutation.customerId);
  if (!current?.updated_at) throw new Error("بيانات العميل غير موجودة في النسخة المحلية.");

  await enqueueOfflineCustomerMutation(scope, {
    customerId: mutation.customerId,
    expectedUpdatedAt: current.updated_at,
    kind: mutation.kind,
    payload: mutation.payload,
  });

  const now = new Date().toISOString();
  const nextRows = mutation.kind === "delete"
    ? rows.filter((row) => row.id !== mutation.customerId)
    : rows.map((row) => {
        if (row.id !== mutation.customerId) return row;
        if (mutation.kind === "update") return { ...row, ...(mutation.payload.patch as Record<string, unknown>), updated_at: now };
        if (mutation.kind === "archive") return {
          ...row,
          status: "archived",
          previous_status: mutation.payload.previousStatus ?? row.status,
          archived_at: mutation.payload.archivedAt ?? now,
          updated_at: now,
        };
        return {
          ...row,
          status: mutation.payload.previousStatus === "reserved" ? "reserved" : "active",
          previous_status: null,
          archived_at: null,
          updated_at: now,
        };
      });
  await saveOfflineCustomers(scope, nextRows);
  return { queuedOffline: true };
}

export async function readOfflineCustomerMutations(
  scope: OfflineCustomerScope,
): Promise<Array<OfflineCustomerMutationRecord & { payload: Record<string, unknown> }>> {
  const key = unlockedKeys.get(scope.scopeKey);
  if (!key) return [];
  const db = await openOfflineDb();
  try {
    const rows = await new Promise<OfflineCustomerMutationRecord[]>((resolve, reject) => {
      const request = db.transaction(MUTATIONS, "readonly").objectStore(MUTATIONS).getAll();
      request.onsuccess = () => resolve(request.result as OfflineCustomerMutationRecord[]);
      request.onerror = () => reject(request.error);
    });
    const result: Array<OfflineCustomerMutationRecord & { payload: Record<string, unknown> }> = [];
    for (const row of rows) {
      if (row.scopeKey !== scope.scopeKey || row.userId !== scope.userId || row.tenantId !== scope.tenantId) continue;
      try {
        const clear = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: fromBase64(row.iv) },
          key,
          fromBase64(row.ciphertext),
        );
        result.push({ ...row, payload: JSON.parse(new TextDecoder().decode(clear)) as Record<string, unknown> });
      } catch {
        // Never send a queue item whose encrypted payload cannot be verified.
      }
    }
    return result.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } finally {
    db.close();
  }
}

export async function updateOfflineMutationState(
  id: string,
  state: "pending" | "conflict",
  conflictReason?: string,
): Promise<void> {
  const db = await openOfflineDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(MUTATIONS, "readwrite");
      const store = tx.objectStore(MUTATIONS);
      const request = store.get(id);
      request.onsuccess = () => {
        if (request.result) store.put({ ...request.result, state, conflictReason });
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    if (typeof window !== "undefined") window.dispatchEvent(new Event("nl:offline-queue-updated"));
  } finally {
    db.close();
  }
}

export async function removeOfflineMutation(id: string): Promise<void> {
  const db = await openOfflineDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(MUTATIONS, "readwrite");
      tx.objectStore(MUTATIONS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    if (typeof window !== "undefined") window.dispatchEvent(new Event("nl:offline-queue-updated"));
  } finally {
    db.close();
  }
}

export async function saveOfflineCustomers<T>(scope: OfflineCustomerScope, data: T): Promise<void> {
  const key = unlockedKeys.get(scope.scopeKey);
  if (!key) return;
  try {
    const iv = randomBytes(12);
    const plaintext = new TextEncoder().encode(JSON.stringify(data));
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
    const snapshot: EncryptedSnapshot = {
      scopeKey: scope.scopeKey,
      userId: scope.userId,
      tenantId: scope.tenantId,
      savedAt: new Date().toISOString(),
      iv: toBase64(iv),
      ciphertext: toBase64(new Uint8Array(ciphertext)),
    };
    await writeRecord(SNAPSHOTS, snapshot);
  } catch (error) {
    console.warn("Net Lite could not save the encrypted offline customer snapshot", error);
  }
}

export async function loadOfflineCustomers<T>(scope: OfflineCustomerScope): Promise<T | null> {
  const key = unlockedKeys.get(scope.scopeKey);
  if (!key) return null;
  try {
    const snapshot = await readRecord<EncryptedSnapshot>(SNAPSHOTS, scope.scopeKey);
    if (!snapshot || snapshot.userId !== scope.userId || snapshot.tenantId !== scope.tenantId) return null;
    const clear = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64(snapshot.iv) },
      key,
      fromBase64(snapshot.ciphertext),
    );
    return JSON.parse(new TextDecoder().decode(clear)) as T;
  } catch {
    return null;
  }
}

export async function clearOfflineCustomerCache(): Promise<void> {
  unlockedKeys.clear();
  let db: IDBDatabase | undefined;
  try {
    db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction([SNAPSHOTS, ACTIVE_SCOPES, PROTECTION, MUTATIONS], "readwrite");
      tx.objectStore(SNAPSHOTS).clear();
      tx.objectStore(ACTIVE_SCOPES).clear();
      tx.objectStore(PROTECTION).clear();
      tx.objectStore(MUTATIONS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch (error) {
    console.warn("Net Lite could not clear the offline customer cache", error);
  } finally {
    db?.close();
  }
}
