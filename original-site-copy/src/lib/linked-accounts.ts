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
  // localStorage and sessionStorage can briefly diverge across tabs. Prefer
  // the copy with the newest token expiry, then the most recently saved copy.
  return candidates.sort((a, b) =>
    (b.expires_at ?? 0) - (a.expires_at ?? 0) ||
    (b.updated_at ?? 0) - (a.updated_at ?? 0)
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
  let saved = false;
  for (const storage of getAvailableStorages()) {
    try {
      storage.setItem(key, value);
      saved = storage.getItem(key) === value || saved;
    } catch {
      // One storage may be unavailable; the other can still preserve the session.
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
  const candidate = error as { code?: unknown; message?: unknown; status?: unknown } | null;
  return {
    code: typeof candidate?.code === "string" ? candidate.code.toLowerCase() : "",
    message: typeof candidate?.message === "string" ? candidate.message.toLowerCase() : "",
    status: typeof candidate?.status === "number" ? candidate.status : 0,
  };
}

function isExpiredLinkedSession(error: unknown) {
  const { code, message } = authErrorDetails(error);
  return /session_not_found|refresh_token_not_found|refresh_token_already_used|refresh_token_reuse_detected|invalid_refresh_token|invalid_grant/.test(code) ||
    /session not found|refresh token.*(invalid|not found|revoked|already used|reuse)|invalid refresh token/.test(message);
}

function linkedSessionFailure(error: unknown) {
  if (isExpiredLinkedSession(error)) {
    return "جلسة هذا الحساب انتهت أو أُلغيت. اضغط «إضافة حساب» مرة أخرى وأدخل كلمة مروره لتحديث الجلسة؛ الربط نفسه محفوظ.";
  }
  return "تعذر الاتصال بخدمة تسجيل الدخول أثناء استعادة الحساب. لم نحذف جلسة الحساب أو الربط؛ تحقق من الاتصال وحاول مرة أخرى.";
}

export async function switchLinkedAccount(userId: string) {
  if (!userId) throw new Error("الحساب المطلوب غير محدد.");

  const { supabase } = await import("@/integrations/supabase/client");
  const { data: currentData, error: currentError } = await supabase.auth.getSession();
  if (currentError || !currentData.session) {
    throw new Error("انتهت جلسة الحساب الحالي. سجّل الدخول مرة أخرى.");
  }

  const currentSession = currentData.session;
  if (currentSession.user.id === userId) return;

  // Save the account being left before touching the active Supabase session.
  saveLinkedAccountSession(currentSession);

  const stored = readStoredSession(userId);
  if (!stored?.access_token || !stored.refresh_token) {
    throw new Error("جلسة الحساب الآخر غير محفوظة على هذا الجهاز. اضغط «إضافة حساب» وأدخل بياناته مرة أخرى؛ لن يتم فك الربط.");
  }

  // Restore/refresh the target in an isolated client first. This prevents an
  // invalid target token from clearing or overwriting the currently signed-in account.
  const isolatedClient = createClient(supabase.supabaseUrl, supabase.supabaseKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  try {
    let targetSession: Session | null = null;
    const isolatedRestore = await isolatedClient.auth.setSession({
      access_token: stored.access_token,
      refresh_token: stored.refresh_token,
    });

    if (isolatedRestore.error || !isolatedRestore.data.session) {
      if (!isExpiredLinkedSession(isolatedRestore.error)) {
        throw new Error(linkedSessionFailure(isolatedRestore.error));
      }

      // A stored access token may refer to a session that has already rotated.
      // Try the refresh token separately before asking the user to re-authenticate.
      const refreshed = await isolatedClient.auth.refreshSession({
        refresh_token: stored.refresh_token,
      });
      if (refreshed.error || !refreshed.data.session) {
        throw new Error(linkedSessionFailure(refreshed.error ?? isolatedRestore.error));
      }
      targetSession = refreshed.data.session;
    } else {
      targetSession = isolatedRestore.data.session;
    }

    if (targetSession.user.id !== userId) {
      throw new Error("بيانات الجلسة المحفوظة لا تخص الحساب المطلوب. أعد إضافة الحساب للتحقق منه.");
    }

    const { data: targetUser, error: targetUserError } = await isolatedClient.auth.getUser(
      targetSession.access_token,
    );
    if (targetUserError || targetUser.user?.id !== userId) {
      throw new Error(linkedSessionFailure(targetUserError));
    }

    // Persist any rotated refresh token before activating the account in the main client.
    saveLinkedAccountSession(targetSession);

    const activated = await supabase.auth.setSession({
      access_token: targetSession.access_token,
      refresh_token: targetSession.refresh_token,
    });

    if (activated.error || !activated.data.session || activated.data.session.user.id !== userId) {
      const rollback = await supabase.auth.setSession({
        access_token: currentSession.access_token,
        refresh_token: currentSession.refresh_token,
      });
      if (rollback.error) {
        throw new Error("تعذر تفعيل الحساب الجديد أو الرجوع للحساب الحالي. حدّث الصفحة وسجّل الدخول للحساب الحالي مرة أخرى.");
      }
      throw new Error(linkedSessionFailure(activated.error));
    }

    const { data: verified, error: verifyError } = await supabase.auth.getUser(
      activated.data.session.access_token,
    );
    if (verifyError || verified.user?.id !== userId) {
      const rollback = await supabase.auth.setSession({
        access_token: currentSession.access_token,
        refresh_token: currentSession.refresh_token,
      });
      if (rollback.error) {
        throw new Error("تعذر تأكيد الحساب الجديد أو استعادة الحساب السابق. حدّث الصفحة وسجّل الدخول مرة أخرى.");
      }
      throw new Error("لم نتمكن من تأكيد الحساب الجديد. رجعنا للحساب السابق واحتفظنا بجلسة الحساب الآخر.");
    }

    saveLinkedAccountSession(activated.data.session);
    window.location.reload();
  } finally {
    // Do not call signOut here, even with scope:"local": this isolated client
    // holds the exact same target refresh token now active in the main client.
    // Signing it out would revoke the session that we just restored.
  }
}
