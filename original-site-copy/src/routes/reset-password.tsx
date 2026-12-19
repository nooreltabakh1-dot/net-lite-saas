import { useEffect, useState } from "react";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/app/common";
import { Logo } from "@/components/app/logo";
import { markAppReady } from "@/lib/app-ready";
import { getPlatformMaintenanceStatus } from "@/lib/platform-maintenance";

export const Route = createFileRoute("/reset-password")({
  beforeLoad: async () => {
    let maintenanceEnabled = true;
    try {
      maintenanceEnabled = (await getPlatformMaintenanceStatus()).enabled;
    } catch {
      // Fail closed when the platform maintenance state cannot be verified.
      throw redirect({ to: "/maintenance" });
    }
    if (maintenanceEnabled) throw redirect({ to: "/maintenance" });
  },
  head: () => ({
    meta: [
      { title: "تفعيل الحساب | Net Lite" },
      { name: "description", content: "تفعيل حساب Net Lite وتعيين كلمة المرور." },
      { property: "og:title", content: "تفعيل الحساب | Net Lite" },
      { property: "og:description", content: "تفعيل حساب Net Lite وتعيين كلمة المرور." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ResetPassword,
});

function ResetPassword() {
  const navigate = useNavigate();
  const flow = new URLSearchParams(window.location.search).get("flow");
  const isInvite = flow === "invite";
  const [pw, setPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [recoveryAuthorized, setRecoveryAuthorized] = useState(() => {
    if (typeof window === "undefined" || isInvite) return isInvite;
    try {
      const issuedAt = Number(sessionStorage.getItem("nl-password-recovery-authorized-at"));
      return Number.isFinite(issuedAt) && issuedAt > 0 && Date.now() - issuedAt <= 15 * 60_000;
    } catch { return false; }
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // This public route must not remain covered by the global startup screen.
    markAppReady();
    if (isInvite) return;

    const acceptRecoveryEvent = () => {
      const issuedAt = Date.now();
      try { sessionStorage.setItem("nl-password-recovery-authorized-at", String(issuedAt)); } catch { /* Storage may be unavailable. */ }
      setRecoveryAuthorized(true);
    };
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") acceptRecoveryEvent();
      if (event === "SIGNED_OUT") {
        try { sessionStorage.removeItem("nl-password-recovery-authorized-at"); } catch { /* Storage may be unavailable. */ }
        setRecoveryAuthorized(false);
      }
    });

    // Re-check the short-lived marker after the auth client has initialized.
    try {
      const issuedAt = Number(sessionStorage.getItem("nl-password-recovery-authorized-at"));
      if (Number.isFinite(issuedAt) && issuedAt > 0 && Date.now() - issuedAt <= 15 * 60_000) {
        setRecoveryAuthorized(true);
      }
    } catch { /* Storage may be unavailable. */ }
    return () => data.subscription.unsubscribe();
  }, [isInvite]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 8) return void toast.error("كلمة المرور يجب ألا تقل عن 8 أحرف");
    if (!isInvite) {
      // Re-check the recovery authorization at submission time. The page can
      // remain open after the short-lived recovery window has expired.
      let issuedAt = 0;
      try {
        issuedAt = Number(sessionStorage.getItem("nl-password-recovery-authorized-at"));
      } catch {
        // Recovery must fail closed when its short-lived marker is unavailable.
      }
      const recoveryAge = Date.now() - issuedAt;
      const recoveryWindowValid =
        Number.isFinite(issuedAt) && issuedAt > 0 && recoveryAge >= 0 && recoveryAge <= 15 * 60_000;
      if (!recoveryWindowValid) {
        try { sessionStorage.removeItem("nl-password-recovery-authorized-at"); } catch { /* Storage may be unavailable. */ }
        setRecoveryAuthorized(false);
        return void toast.error("رابط الاستعادة غير صالح أو انتهت صلاحيته. اطلب رابطًا جديدًا.");
      }
      if (!recoveryAuthorized) {
        return void toast.error("رابط الاستعادة غير صالح أو انتهت صلاحيته. اطلب رابطًا جديدًا.");
      }
    }
    if (pw !== confirmPw) {
      return void toast.error("كلمتا المرور غير متطابقتين. راجع التأكيد وحاول مرة أخرى.");
    }

    setBusy(true);
    try {
      // Both invite and recovery links must first establish a verified Auth session.
      // The URL flow only selects the screen; it never grants permission by itself.
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!sessionData.session) {
        toast.error(
          isInvite
            ? "رابط تفعيل الحساب غير صالح أو انتهت صلاحيته. تواصل مع الإدارة لإرسال دعوة جديدة."
            : "رابط الاستعادة غير صالح أو انتهت صلاحيته. ارجع لتسجيل الدخول واطلب رابطًا جديدًا.",
        );
        return;
      }

      const { error } = await supabase.auth.updateUser({ password: pw });
      if (error) throw error;
      if (!isInvite) {
        try { sessionStorage.removeItem("nl-password-recovery-authorized-at"); } catch { /* Storage may be unavailable. */ }
        setRecoveryAuthorized(false);
      }

      toast.success(isInvite ? "تم تفعيل حسابك وتعيين كلمة المرور بنجاح" : "تم تحديث كلمة المرور بنجاح");
      await navigate({ to: "/dashboard", replace: true });
    } catch (error) {
      console.error("Password setup/update failed", { flow: isInvite ? "invite" : "recovery", error });
      const message = error instanceof Error ? error.message : String(error ?? "");
      if (/password.*(weak|short|characters)|should be at least/i.test(message)) {
        toast.error("كلمة المرور ضعيفة، استخدم 8 أحرف على الأقل.");
      } else if (/fetch|network|offline|timeout/i.test(message)) {
        toast.error("تعذر الاتصال بالخادم. افحص الإنترنت وحاول مرة أخرى.");
      } else {
        toast.error(
          isInvite
            ? "تعذر تفعيل الحساب. قد يكون رابط الدعوة انتهت صلاحيته؛ تواصل مع الإدارة لإرسال دعوة جديدة."
            : "تعذر تحديث كلمة المرور. قد يكون رابط الاستعادة انتهت صلاحيته؛ اطلب رابطًا جديدًا.",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center px-4 py-8">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex justify-center">
          <Logo size="lg" />
        </div>
        <form onSubmit={submit} className="space-y-4 rounded-3xl border bg-card p-6">
          <h1 className="text-xl font-bold">
            {isInvite ? "تفعيل حسابك لأول مرة" : "إعادة تعيين كلمة المرور"}
          </h1>
          <p className="text-sm text-muted-foreground">
            {isInvite
              ? "أهلاً بك في Net Lite. أنشئ كلمة مرور لحسابك ثم أكدها لإكمال تفعيل الدخول."
              : "اكتب كلمة مرور جديدة لا تقل عن 8 أحرف لحسابك."}
          </p>
          {!isInvite && !recoveryAuthorized && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              رابط الاستعادة غير صالح أو انتهت صلاحيته. ارجع لتسجيل الدخول واطلب رابط استعادة جديدًا.
            </p>
          )}
          <Field label={isInvite ? "إنشاء كلمة المرور" : "كلمة المرور الجديدة"}>
            <Input
              type="password"
              dir="ltr"
              className="text-start"
              autoComplete="new-password"
              minLength={8}
              required
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              disabled={busy}
            />
          </Field>
          <Field label="تأكيد كلمة المرور">
              <Input
                type="password"
                dir="ltr"
                className="text-start"
                autoComplete="new-password"
                minLength={8}
                required
                value={confirmPw}
                onChange={(e) => setConfirmPw(e.target.value)}
                disabled={busy}
              />
          </Field>
          <Button type="submit" className="w-full" size="lg" disabled={busy || (!isInvite && !recoveryAuthorized)}>
            {busy
              ? isInvite ? "جارٍ تفعيل الحساب..." : "جارٍ حفظ كلمة المرور..."
              : isInvite ? "تفعيل الحساب والدخول" : "حفظ كلمة المرور"}
          </Button>
        </form>
      </div>
    </div>
  );
}
