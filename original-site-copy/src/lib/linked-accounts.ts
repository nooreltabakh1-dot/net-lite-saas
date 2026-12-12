import type { Session } from "@supabase/supabase-js";

const SESSION_PREFIX = "nl-linked-account-session-v1:";

type StoredSession = { access_token?: string; refresh_token?: string };

export function linkedAccountSessionKey(userId: string) {
  return SESSION_PREFIX + userId;
}

function readStoredSession(userId: string): StoredSession | null {
  const key = linkedAccountSessionKey(userId);
  for (const storage of [window.localStorage, window.sessionStorage]) {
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
  if (typeof window === "undefined" || !session?.user?.id) return;
  const key = linkedAccountSessionKey(session.user.id);
  const value = JSON.stringify({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
  });
  let saved = false;
  for (const storage of [window.localStorage, window.sessionStorage]) {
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
  if (typeof window === "undefined") return;
  const key = linkedAccountSessionKey(userId);
  for (const storage of [window.localStorage, window.sessionStorage]) {
    try { storage.removeItem(key); } catch { /* best effort */ }
  }
}

export async function switchLinkedAccount(userId: string) {
  const { supabase } = await import("@/integrations/supabase/client");
  const { data: currentData, error: currentError } = await supabase.auth.getSession();
  if (currentError || !currentData.session) throw new Error("انتهت جلسة الحساب الحالي. سجّل الدخول مرة أخرى.");

  saveLinkedAccountSession(currentData.session);

  const stored = readStoredSession(userId);
  if (!stored?.access_token || !stored.refresh_token) {
    throw new Error("جلسة الحساب الآخر غير محفوظة على هذا الجهاز. أضف الحساب مرة أخرى.");
  }

  const { error } = await supabase.auth.setSession({
    access_token: stored.access_token,
    refresh_token: stored.refresh_token,
  });
  if (error) {
    removeLinkedAccountSession(userId);
    throw new Error("تعذر استعادة جلسة الحساب الآخر. أضفه مرة أخرى للتحقق منه.");
  }

  window.location.reload();
}
