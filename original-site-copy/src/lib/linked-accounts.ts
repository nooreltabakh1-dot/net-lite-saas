import type { Session } from "@supabase/supabase-js";

const SESSION_PREFIX = "nl-linked-account-session-v1:";

type StoredSession = { access_token?: string; refresh_token?: string };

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
  for (const storage of getAvailableStorages()) {
    try {
      const raw = storage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as StoredSession;
      if (parsed.access_token && parsed.refresh_token) return parsed;
    } catch {
      // Try the other browser storage before reporting that the session is missing.
    }
  }
  return null;
}

export function saveLinkedAccountSession(session: Session | null) {
  if (typeof window === "undefined" || !session?.user?.id || !session.access_token || !session.refresh_token) return;
  const key = linkedAccountSessionKey(session.user.id);
  const value = JSON.stringify({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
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

export async function switchLinkedAccount(userId: string) {
  if (!userId) throw new Error("الحساب المطلوب غير محدد.");

  const { supabase } = await import("@/integrations/supabase/client");
  const { data: currentData, error: currentError } = await supabase.auth.getSession();
  if (currentError || !currentData.session) {
    throw new Error("انتهت جلسة الحساب الحالي. سجّل الدخول مرة أخرى.");
  }

  const currentSession = currentData.session;
  if (currentSession.user.id === userId) return;

  // Preserve the account being left before attempting any account transition.
  saveLinkedAccountSession(currentSession);

  const stored = readStoredSession(userId);
  if (!stored?.access_token || !stored.refresh_token) {
    throw new Error("جلسة الحساب الآخر غير محفوظة على هذا الجهاز. أضف الحساب مرة أخرى.");
  }

  const { data, error } = await supabase.auth.setSession({
    access_token: stored.access_token,
    refresh_token: stored.refresh_token,
  });

  if (error || !data.session) {
    // Do not delete the stored credentials on a transient network/auth failure.
    throw new Error("تعذر استعادة جلسة الحساب الآخر. تحقق من الاتصال وحاول مرة أخرى؛ وإذا انتهت صلاحية الجلسة فأعد ربط الحساب.");
  }

  if (data.session.user.id !== userId) {
    await supabase.auth.setSession({
      access_token: currentSession.access_token,
      refresh_token: currentSession.refresh_token,
    }).catch(() => undefined);
    throw new Error("تعذر التحقق من هوية الحساب المطلوب. أعد المحاولة.");
  }

  const { data: verified, error: verifyError } = await supabase.auth.getUser();
  if (verifyError || verified.user?.id !== userId) {
    // Roll back to the previous account if the newly restored session cannot be verified.
    const rollback = await supabase.auth.setSession({
      access_token: currentSession.access_token,
      refresh_token: currentSession.refresh_token,
    });
    if (rollback.error) {
      throw new Error("تعذر التحقق من الحساب الجديد أو الرجوع للحساب السابق. حدّث الصفحة وسجّل الدخول مرة أخرى.");
    }
    throw new Error("لم نتمكن من تأكيد الحساب الجديد. تم الاحتفاظ بالحساب السابق؛ حاول مرة أخرى.");
  }

  window.location.reload();
}
