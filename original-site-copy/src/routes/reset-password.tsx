import { useEffect, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/app/common";
import { Logo } from "@/components/app/logo";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: "تعيين كلمة مرور جديدة | Net Lite" },
      { name: "description", content: "تعيين كلمة مرور جديدة لحساب Net Lite." },
      { property: "og:title", content: "تعيين كلمة مرور جديدة | Net Lite" },
      { property: "og:description", content: "تعيين كلمة مرور جديدة لحساب Net Lite." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ResetPassword,
});

function ResetPassword() {
  const navigate = useNavigate();
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // This public route must not remain covered by the global startup screen.
    window.dispatchEvent(new Event("net-lite-app-ready"));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 8) return void toast.error("كلمة المرور يجب ألا تقل عن 8 أحرف");

    setBusy(true);
    try {
      // Do not rely on PASSWORD_RECOVERY / SIGNED_IN timing to enable the form.
      // Supabase may finish the PKCE exchange before this route subscribes.
      // The authenticated session is the actual authorization required by updateUser.
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!sessionData.session) {
        toast.error("رابط الاستعادة غير صالح أو انتهت صلاحيته. ارجع لتسجيل الدخول واطلب رابطًا جديدًا.");
        return;
      }

      const { error } = await supabase.auth.updateUser({ password: pw });
      if (error) throw error;

      toast.success("تم تحديث كلمة المرور بنجاح");
      await navigate({ to: "/dashboard", replace: true });
    } catch (error) {
      console.error("Password recovery update failed", error);
      const message = error instanceof Error ? error.message : String(error ?? "");
      if (/password.*(weak|short|characters)|should be at least/i.test(message)) {
        toast.error("كلمة المرور ضعيفة، استخدم 8 أحرف على الأقل.");
      } else if (/fetch|network|offline|timeout/i.test(message)) {
        toast.error("تعذر الاتصال بالخادم. افحص الإنترنت وحاول مرة أخرى.");
      } else {
        toast.error("تعذر تحديث كلمة المرور. قد يكون رابط الاستعادة انتهت صلاحيته؛ اطلب رابطًا جديدًا.");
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
          <h1 className="text-xl font-bold">كلمة مرور جديدة</h1>
          <p className="text-sm text-muted-foreground">
            اكتب كلمة مرور جديدة لا تقل عن 8 أحرف. سيتم التحقق من صلاحية رابطك عند الحفظ.
          </p>
          <Field label="كلمة المرور الجديدة">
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
          <Button type="submit" className="w-full" size="lg" disabled={busy}>
            {busy ? "جارٍ حفظ كلمة المرور..." : "حفظ كلمة المرور"}
          </Button>
        </form>
      </div>
    </div>
  );
}
