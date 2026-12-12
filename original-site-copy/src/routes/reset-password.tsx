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
  const [ready, setReady] = useState(false);
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // This route is public and must dismiss the global startup overlay even
    // while Supabase finishes exchanging the recovery link for a session.
    window.dispatchEvent(new Event("net-lite-app-ready"));

    const hasRecoveryHash = window.location.hash.includes("type=recovery");
    const hasPkceCode = new URLSearchParams(window.location.search).has("code");

    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") setReady(true);
    });

    // Implicit-flow recovery links carry the recovery type in the URL hash.
    // PKCE links are enabled only after Supabase emits PASSWORD_RECOVERY.
    if (hasRecoveryHash) setReady(true);

    // For PKCE links, Supabase exchanges the code automatically. If that
    // exchange already completed before this listener mounted, recover the
    // resulting session without enabling the form for unrelated old sessions.
    if (hasPkceCode) {
      void supabase.auth.getSession().then(({ data: sessionData, error }) => {
        if (!error && sessionData.session) setReady(true);
      });
    }

    return () => data.subscription.unsubscribe();
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 8) return void toast.error("كلمة المرور يجب ألا تقل عن 8 أحرف");
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) return void toast.error("تعذر تحديث كلمة المرور، اطلب رابطًا جديدًا");
    toast.success("تم تحديث كلمة المرور");
    navigate({ to: "/dashboard", replace: true });
  }

  return (
    <div className="flex min-h-dvh items-center justify-center px-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex justify-center">
          <Logo size="lg" />
        </div>
        <form onSubmit={submit} className="space-y-4 rounded-3xl border bg-card p-6">
          <h1 className="text-xl font-bold">كلمة مرور جديدة</h1>
          {!ready && <p className="text-sm text-muted-foreground">افتح هذه الصفحة من رابط الاستعادة المرسل إلى بريدك.</p>}
          <Field label="كلمة المرور الجديدة">
            <Input type="password" dir="ltr" className="text-start" value={pw} onChange={(e) => setPw(e.target.value)} disabled={!ready} />
          </Field>
          <Button type="submit" className="w-full" size="lg" disabled={!ready || busy}>
            حفظ كلمة المرور
          </Button>
        </form>
      </div>
    </div>
  );
}
