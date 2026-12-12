import { createClient, type Session } from "@supabase/supabase-js";

const SESSION_PREFIX = "nl-linked-account-session-v1:";

type StoredSession = { access_token?: string; refresh_token?: string; expires_at?: number; updated_at?: number };

function getAvailableStorages(): Storage[] {
  if (typeof window === "undefined") return [];
  const available: Storage[] = [];
  for (const getStorage of [
    () => window.localStorage,
    () => window.sessionStorage,
  ]) {
    try {
      const storage = getStorage();
      storage.getItem("__net_lite_storage_probe__");
      if (!available.includes(storage)) available.push(storage);
    } catch {
      // Browser privacy settings can make an individual storage unavailable.
    }
  }
  return available;
}

export function linkedAccountSessionKey(userId: string) {
  return SESSION_PREFIX + userId;
}

export function hasLinkedAccountSession(userId: string): boolean {
  const stored = readStoredSession(userId);
  return !!stored?.access_token && !!stored.refresh_token;
}

function readStoredSession(userId: string): StoredSession | null {
  const key = linkedAccountSessionKey(userId);
  const candidates: StoredSession[] = [];
  for (const storage of getAvailableStorages()) {
    try {
      const raw = storage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as StoredSession;
      if (parsed.access_token && parsed.refresh_token) candidates.push(parsed);
    } catch {
      // Ignore a malformed copy and inspect the other browser storage.
    }
  }
  // Prefer the most recently persisted token pair. Refresh tokens are single-use,
  // so choosing by expiry alone can resurrect an older, already-consumed token.
  return candidates.sort((a, b) =>
    (b.updated_at ?? 0) - (a.updated_at ?? 0) ||
    (b.expires_at ?? 0) - (a.expires_at ?? 0)
  )[0] ?? null;
}

export function saveLinkedAccountSession(session: Session | null) {
  if (typeof window === "undefined" || !session?.user?.id || !session.access_token || !session.refresh_token) return;
  const key = linkedAccountSessionKey(session.user.id);
  const value = JSON.stringify({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at ?? 0,
    updated_at: Date.now(),
  });
  const storages = getAvailableStorages();
  let saved = false;
  // Keep exactly one canonical copy (localStorage, with sessionStorage as fallback).
  // Duplicating rotating refresh tokens across two stores makes stale-token recovery
  // ambiguous on mobile browsers and after tab/app suspension.
  for (const storage of storages) {
    try {
      storage.setItem(key, value);
      if (storage.getItem(key) === value) {
        saved = true;
        for (const other of storages) {
          if (other === storage) continue;
          try { other.removeItem(key); } catch { /* best effort migration cleanup */ }
        }
        break;
      }
    } catch {
      // Try the next available browser storage.
    }
  }
  if (!saved) throw new Error("تعذر حفظ جلسة الحساب المرتبط على هذا الجهاز.");
}

export function removeLinkedAccountSession(userId: string) {
  const key = linkedAccountSessionKey(userId);
  for (const storage of getAvailableStorages()) {
    try { storage.removeItem(key); } catch { /* best effort */ }
  }
}

function authErrorDetails(error: unknown) {
  const candidate = error as { name?: unknown; code?: unknown; message?: unknown; status?: unknown } | null;
  return {
    name: typeof candidate?.name === "string" ? candidate.name : "",
    code: typeof candidate?.code === "string" ? candidate.code.toLowerCase() : "",
    message: typeof candidate?.message === "string" ? candidate.message.toLowerCase() : "",
    status: typeof candidate?.status === "number" ? candidate.status : 0,
  };
}

export function isLinkedAccountSessionExpiredError(error: unknown) {
  const { name, code, message } = authErrorDetails(error);
  return name === "AuthSessionMissingError" ||
    /session_not_found|refresh_token_not_found|refresh_token_already_used|refresh_token_reuse_detected|invalid_refresh_token|invalid_grant/.test(code) ||
    /auth session missing|session not found|refresh token.*(invalid|not found|revoked|already used|reuse)|invalid refresh token/.test(message);
}

const isExpiredLinkedSession = isLinkedAccountSessionExpiredError;

type SwitchStage =
  | "read-current-session"
  | "read-stored-target"
  | "restore-target-session"
  | "refresh-target-session"
  | "verify-target-user"
  | "persist-target-session"
  | "activate-main-session"
  | "verify-main-session"
  | "rollback"
  | "persist-active-session";

const SWITCH_STAGE_LABELS: Record<SwitchStage, string> = {
  "read-current-session": "قراءة جلسة الحساب الحالي",
  "read-stored-target": "قراءة جلسة الحساب المرتبط المحفوظة",
  "restore-target-session": "استعادة جلسة الحساب المرتبط",
  "refresh-target-session": "تجديد جلسة الحساب المرتبط",
  "verify-target-user": "التحقق من هوية الحساب المرتبط",
  "persist-target-session": "حفظ الجلسة المجددة",
  "activate-main-session": "تفعيل الحساب داخل التطبيق",
  "verify-main-session": "التحقق من الحساب بعد التفعيل",
  "rollback": "الرجوع الآمن للحساب السابق",
  "persist-active-session": "حفظ جلسة الحساب بعد التبديل",
};

function safeAuthErrorDetails(error: unknown) {
  const candidate = error as { name?: unknown; code?: unknown; status?: unknown; message?: unknown } | null;
  const rawMessage = typeof candidate?.message === "string" ? candidate.message : "";
  const safeMessage = rawMessage
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[url]")
    .replace(/\bBearer\s+[^\s]+/gi, "Bearer [redacted]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[token]")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi, "[id]")
    .replace(/\b[A-Za-z0-9_-]{48,}\b/g, "[redacted]")
    .replace(/[\r\n]+/g, " ")
    .slice(0, 180);
  return {
    name: typeof candidate?.name === "string" ? candidate.name.slice(0, 80) : "UnknownError",
    code: typeof candidate?.code === "string" ? candidate.code.slice(0, 80) : "none",
    status: typeof candidate?.status === "number" ? candidate.status : 0,
    reason: safeMessage || "تفاصيل إضافية غير متاحة",
  };
}

export class LinkedAccountSwitchError extends Error {
  readonly diagnosticReport: string;
  readonly requiresReauthentication: boolean;
  constructor(message: string, diagnosticReport: string, requiresReauthentication = false) {
    super(message);
    this.name = "LinkedAccountSwitchError";
    this.diagnosticReport = diagnosticReport;
    this.requiresReauthentication = requiresReauthentication;
  }
}

function switchStageMessage(stage: SwitchStage, error: unknown) {
  if (isExpiredLinkedSession(error)) {
    return `جلسة الحساب المرتبط على هذا الجهاز لم تعد صالحة. اضغط «تفعيل على هذا الجهاز» وأدخل كلمة المرور مرة واحدة؛ الربط وبيانات الحساب محفوظة.`;
  }
  return `فشل تبديل الحساب في مرحلة «${SWITCH_STAGE_LABELS[stage]}». لم نحذف جلسة الحساب أو الربط. انسخ تقرير الخطأ وأرسله للدعم.`;
}

export function linkedAccountRpcDiagnostic(stage: string, error: unknown) {
  const details = safeAuthErrorDetails(error);
  return [
    "Net Lite - تقرير تشخيص تبديل الحسابات",
    "وقت الخطأ: " + new Date().toISOString(),
    "المرحلة: " + stage,
    "نوع الخطأ: " + details.name,
    "رمز الخطأ: " + details.code,
    "HTTP status: " + (details.status || "غير متاح"),
    "تفاصيل آمنة: " + details.reason,
  ].join("\n");
}

function buildSwitchDiagnosticReport(stage: SwitchStage, error: unknown) {
  const details = safeAuthErrorDetails(error);
  const occurredAt = new Date().toISOString();
  return [
    "Net Lite - تقرير تشخيص تبديل الحسابات",
    `وقت الخطأ: ${occurredAt}`,
    `المرحلة: ${stage}`,
    `وصف المرحلة: ${SWITCH_STAGE_LABELS[stage]}`,
    `نوع الخطأ: ${details.name}`,
    `رمز الخطأ: ${details.code}`,
    `HTTP status: ${details.status || "غير متاح"}`,
    `تفاصيل آمنة: ${details.reason}`,
  ].join("\n");
}

let isolatedClientSequence = 0;
const refreshQueues = new Map<string, Promise<void>>();

async function withLinkedAccountRefreshLock<T>(userId: string, operation: () => Promise<T>): Promise<T> {
  const lockName = `net-lite-linked-account-refresh:${userId}`;
  if (typeof navigator !== "undefined" && navigator.locks?.request) {
    return navigator.locks.request(lockName, operation);
  }

  // Fallback for browsers without Web Locks: serialize switches in this tab.
  const previous = refreshQueues.get(userId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  const queued = previous.then(() => current);
  refreshQueues.set(userId, queued);
  await previous.catch(() => {});
  try {
    return await operation();
  } finally {
    release();
    if (refreshQueues.get(userId) === queued) refreshQueues.delete(userId);
  }
}

export async function switchLinkedAccount(userId: string) {
  if (!userId) throw new Error("الحساب المطلوب غير محدد.");

  let stage: SwitchStage = "read-current-session";
  let targetSessionInvalid = false;
  try {
    const { supabase } = await import("@/integrations/supabase/client");
    const { data: currentData, error: currentError } = await supabase.auth.getSession();
    if (currentError || !currentData.session) {
      throw new Error("انتهت جلسة الحساب الحالي. سجّل الدخول مرة أخرى.");
    }

    const currentSession = currentData.session;
    if (currentSession.user.id === userId) return;

    // Save the account being left before touching the active Supabase session.
    saveLinkedAccountSession(currentSession);

    const isolatedClient = createClient(supabase.supabaseUrl, supabase.supabaseKey, {
      auth: {
        // Every temporary client gets its own auth namespace. Reusing the main
        // client's default storageKey across GoTrueClient instances can cause
        // undefined concurrent behavior in browser contexts.
        storageKey: `net-lite-linked-switch-${++isolatedClientSequence}`,
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });

    await withLinkedAccountRefreshLock(userId, async () => {
      stage = "read-stored-target";
      const stored = readStoredSession(userId);
      if (!stored?.refresh_token) {
        targetSessionInvalid = true;
        throw new Error("جلسة الحساب الآخر غير محفوظة على هذا الجهاز. أعد تفعيل الحساب المرتبط؛ لن يتم فك الربط.");
      }

      // Refresh directly from the stored refresh token instead of restoring an
      // old access/refresh pair with setSession. Refresh tokens rotate and are
      // single-use; a forced refresh gives us the newest pair before activation.
      stage = "refresh-target-session";
      const refreshed = await isolatedClient.auth.refreshSession({
        refresh_token: stored.refresh_token,
      });
      if (refreshed.error || !refreshed.data.session) {
        if (isExpiredLinkedSession(refreshed.error)) targetSessionInvalid = true;
        throw refreshed.error ?? new Error("No session returned while refreshing target");
      }
      const targetSession = refreshed.data.session;

      if (targetSession.user.id !== userId) {
        targetSessionInvalid = true;
        throw new Error("بيانات الجلسة المحفوظة لا تخص الحساب المطلوب. أعد تفعيل الحساب للتحقق منه.");
      }

      // refreshSession returns the user attached to the server-validated refresh
      // response. Avoid a second getUser(jwt) call here: it can clear client state
      // for an unrelated session when a supplied JWT has been revoked.
      stage = "verify-target-user";
      if (refreshed.data.user?.id !== userId) {
        targetSessionInvalid = true;
        throw new Error("Target user identity did not match");
      }

      // Persist the rotated token before activating it in the primary client.
      stage = "persist-target-session";
      saveLinkedAccountSession(targetSession);

      stage = "activate-main-session";
      const activated = await supabase.auth.setSession({
        access_token: targetSession.access_token,
        refresh_token: targetSession.refresh_token,
      });

      if (activated.error || !activated.data.session || activated.data.session.user.id !== userId) {
        stage = "rollback";
        const rollback = await supabase.auth.setSession({
          access_token: currentSession.access_token,
          refresh_token: currentSession.refresh_token,
        });
        if (rollback.error) {
          throw new Error("تعذر تفعيل الحساب الجديد أو الرجوع للحساب الحالي. حدّث الصفحة وسجّل الدخول للحساب الحالي مرة أخرى.");
        }
        stage = "activate-main-session";
        throw activated.error ?? new Error("Activated session did not match the requested account");
      }

      stage = "verify-main-session";
      const { data: verified, error: verifyError } = await supabase.auth.getUser(
        activated.data.session.access_token,
      );
      if (verifyError || verified.user?.id !== userId) {
        stage = "rollback";
        const rollback = await supabase.auth.setSession({
          access_token: currentSession.access_token,
          refresh_token: currentSession.refresh_token,
        });
        if (rollback.error) {
          throw new Error("تعذر تأكيد الحساب الجديد أو استعادة الحساب السابق. حدّث الصفحة وسجّل الدخول مرة أخرى.");
        }
        stage = "verify-main-session";
        throw verifyError ?? new Error("Verified user did not match the requested account");
      }

      stage = "persist-active-session";
      saveLinkedAccountSession(activated.data.session);
    });

    window.location.reload();
  } catch (error) {
    if (targetSessionInvalid) removeLinkedAccountSession(userId);
    const details = safeAuthErrorDetails(error);
    // Deliberately exclude messages, URLs, tokens, user IDs and response bodies.
    console.error("[linked-account-switch] failed", { stage, ...details });
    throw new LinkedAccountSwitchError(
      targetSessionInvalid
        ? "جلسة الحساب المرتبط على هذا الجهاز لم تعد صالحة. اضغط «تفعيل على هذا الجهاز» وأدخل كلمة المرور مرة واحدة؛ الربط وبيانات الحساب محفوظة."
        : switchStageMessage(stage, error),
      buildSwitchDiagnosticReport(stage, error),
      targetSessionInvalid,
    );
  }
}
