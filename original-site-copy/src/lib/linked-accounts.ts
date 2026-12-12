import type { Session } from "@supabase/supabase-js";

const SESSION_PREFIX = "nl-linked-account-session-v1:";

export function linkedAccountSessionKey(userId: string) {
  return SESSION_PREFIX + userId;
}

export function saveLinkedAccountSession(session: Session | null) {
  if (typeof window === "undefined" || !session?.user?.id) return;
  try {
    // Store only the same access/refresh-token pair already used by Supabase Auth.
    // No password is ever persisted by this feature.
    localStorage.setItem(linkedAccountSessionKey(session.user.id), JSON.stringify({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    }));
  } catch {
    throw new Error("تعذر حفظ جلسة الحساب المرتبط على هذا الجهاز.");
  }
}

export function removeLinkedAccountSession(userId: string) {
  if (typeof window === "undefined") return;
  try { localStorage.removeItem(linkedAccountSessionKey(userId)); } catch { /* best effort */ }
}

export async function switchLinkedAccount(userId: string) {
  const { supabase } = await import("@/integrations/supabase/client");
  const { data: currentData, error: currentError } = await supabase.auth.getSession();
  if (currentError || !currentData.session) throw new Error("انتهت جلسة الحساب الحالي. سجّل الدخول مرة أخرى.");

  saveLinkedAccountSession(currentData.session);

  let stored: { access_token?: string; refresh_token?: string } | null = null;
  try {
    const raw = localStorage.getItem(linkedAccountSessionKey(userId));
    stored = raw ? JSON.parse(raw) as { access_token?: string; refresh_token?: string } : null;
  } catch {
    stored = null;
  }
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
