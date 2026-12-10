import { supabase } from "@/integrations/supabase/client";

export type OfflineCustomerScope = {
  userId: string;
  tenantId: string;
  scopeKey: string;
};

type Snapshot<T> = {
  scopeKey: string;
  userId: string;
  tenantId: string;
  savedAt: string;
  data: T;
};

type ActiveScope = {
  userId: string;
  tenantId: string;
};

const DB_NAME = "net-lite-offline-v1";
const DB_VERSION = 1;
const SNAPSHOTS = "customer-snapshots";
const ACTIVE_SCOPES = "active-scopes";

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable"));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SNAPSHOTS)) {
        db.createObjectStore(SNAPSHOTS, { keyPath: "scopeKey" });
      }
      if (!db.objectStoreNames.contains(ACTIVE_SCOPES)) {
        db.createObjectStore(ACTIVE_SCOPES, { keyPath: "userId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open offline database"));
  });
}

function scopeKey(userId: string, tenantId: string) {
  return `${userId}:${tenantId}`;
}

async function readActiveScope(userId: string): Promise<OfflineCustomerScope | null> {
  let db: IDBDatabase | undefined;
  try {
    db = await openOfflineDb();
    const row = await new Promise<ActiveScope | undefined>((resolve, reject) => {
      const request = db!.transaction(ACTIVE_SCOPES, "readonly").objectStore(ACTIVE_SCOPES).get(userId);
      request.onsuccess = () => resolve(request.result as ActiveScope | undefined);
      request.onerror = () => reject(request.error);
    });
    if (!row?.tenantId) return null;
    return { userId, tenantId: row.tenantId, scopeKey: scopeKey(userId, row.tenantId) };
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

export async function resolveOfflineCustomerScope(): Promise<OfflineCustomerScope | null> {
  try {
    // getSession reads the configured Supabase auth storage; never copy tokens into IndexedDB.
    const { data, error } = await supabase.auth.getSession();
    const userId = data.session?.user.id;
    if (error || !userId) return null;

    if (typeof navigator !== "undefined" && navigator.onLine) {
      try {
        const { data: tenantId, error: tenantError } = await supabase.rpc("current_tenant_id");
        if (!tenantError && typeof tenantId === "string" && tenantId) {
          const db = await openOfflineDb();
          try {
            await new Promise<void>((resolve, reject) => {
              const tx = db.transaction(ACTIVE_SCOPES, "readwrite");
              tx.objectStore(ACTIVE_SCOPES).put({ userId, tenantId } satisfies ActiveScope);
              tx.oncomplete = () => resolve();
              tx.onerror = () => reject(tx.error);
              tx.onabort = () => reject(tx.error);
            });
          } finally {
            db.close();
          }
          return { userId, tenantId, scopeKey: scopeKey(userId, tenantId) };
        }
      } catch {
        // If connectivity is unstable, use only this signed-in user's last known tenant scope.
      }
    }

    return readActiveScope(userId);
  } catch {
    return null;
  }
}

export async function saveOfflineCustomers<T>(scope: OfflineCustomerScope, data: T): Promise<void> {
  let db: IDBDatabase | undefined;
  try {
    db = await openOfflineDb();
    const snapshot: Snapshot<T> = {
      ...scope,
      savedAt: new Date().toISOString(),
      data,
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(SNAPSHOTS, "readwrite");
      tx.objectStore(SNAPSHOTS).put(snapshot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch (error) {
    // Offline caching is best-effort and must not turn a successful server read into an error.
    console.warn("Net Lite could not save the offline customer snapshot", error);
  } finally {
    db?.close();
  }
}

export async function loadOfflineCustomers<T>(scope: OfflineCustomerScope): Promise<T | null> {
  let db: IDBDatabase | undefined;
  try {
    db = await openOfflineDb();
    const snapshot = await new Promise<Snapshot<T> | undefined>((resolve, reject) => {
      const request = db!.transaction(SNAPSHOTS, "readonly").objectStore(SNAPSHOTS).get(scope.scopeKey);
      request.onsuccess = () => resolve(request.result as Snapshot<T> | undefined);
      request.onerror = () => reject(request.error);
    });
    if (!snapshot || snapshot.userId !== scope.userId || snapshot.tenantId !== scope.tenantId) return null;
    return snapshot.data;
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

export async function clearOfflineCustomerCache(): Promise<void> {
  let db: IDBDatabase | undefined;
  try {
    db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction([SNAPSHOTS, ACTIVE_SCOPES], "readwrite");
      tx.objectStore(SNAPSHOTS).clear();
      tx.objectStore(ACTIVE_SCOPES).clear();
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
