import { useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/app/common";
import { Logo } from "@/components/app/logo";

const search = z.object({ redirect: z.string().optional() });

export const Route = createFileRoute("/auth")({
  validateSearch: search,
  head: () => ({
    meta: [
      { title: "تسجيل الدخول | Net Lite – نت لايت" },
      { name: "description", content: "تسجيل دخول صاحب النشاط إلى لوحة تحكم Net Lite." },
      { property: "og:title", content: "تسجيل الدخول | Net Lite" },
      { property: "og:description", content: "تسجيل دخول صاحب النشاط إلى لوحة تحكم Net Lite." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

const authErr = (m: string) => {
  if (/Invalid login credentials/i.test(m)) return "البريد أو كلمة المرور غير صحيحة";
  if (/Email not confirmed/i.test(m)) return "لم يتم تأكيد البريد بعد. افتح رسالة التأكيد في بريدك.";
  if (/already registered/i.test(m)) return "هذا البريد مسجل بالفعل، سجّل الدخول.";
  if (/التسجيل مغلق|Database error saving new user/i.test(m)) return "التسجيل مغلق: هذا البريد غير مسموح له بإنشاء حساب.";
  if (/Password should be/i.test(m)) return "كلمة المرور ضعيفة، استخدم 8 أحرف على الأقل.";
  if (/rate limit/i.test(m)) return "محاولات كثيرة، انتظر قليلًا ثم حاول.";
  return "تعذر إتمام العملية، حاول مرة أخرى";
};

function safeRedirect(r?: string) {
  if (!r) return "/dashboard";
  try {
    const u = new URL(r, window.location.origin);
    if (u.origin !== window.location.origin || u.pathname.startsWith("/auth")) return "/dashboard";
    return u.pathname + u.search;
  } catch {
    return "/dashboard";
  }
}

function AuthPage() {
  const { redirect } = Route.useSearch();
  const navigate = useNavigate();
  const [mode, setMode] = useState<"login" | "signup" | "forgot">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const em = email.trim().toLowerCase();
    if (!z.string().email().safeParse(em).success) return void toast.error("اكتب بريدًا إلكترونيًا صحيحًا");
    setBusy(true);
    try {
      if (mode === "login") {
        if (!password) return void toast.error("اكتب كلمة المرور");
        const { error } = await supabase.auth.signInWithPassword({ email: em, password });
        if (error) return void toast.error(authErr(error.message));
        navigate({ href: safeRedirect(redirect), replace: true });
      } else if (mode === "signup") {
        if (password.length < 8) return void toast.error("كلمة المرور يجب ألا تقل عن 8 أحرف");
        const { data: allowed } = await supabase.rpc("signup_allowed", { _email: em });
        if (!allowed) return void toast.error("التسجيل مغلق: هذا البريد غير مسموح له بإنشاء حساب.");
        const { error } = await supabase.auth.signUp({ email: em, password, options: { emailRedirectTo: window.location.origin } });
        if (error) return void toast.error(authErr(error.message));
        setSent("أرسلنا رسالة تأكيد إلى بريدك. افتحها ثم سجّل الدخول.");
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(em, { redirectTo: `${window.location.origin}/reset-password` });
        if (error) return void toast.error(authErr(error.message));
        setSent("إذا كان البريد مسجلًا ستصلك رسالة لإعادة تعيين كلمة المرور.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-2 text-center">
          <Logo size="lg" />
          <p className="text-sm text-muted-foreground">لوحة التحكم الخاصة بصاحب النشاط</p>
        </div>
        <div className="rounded-3xl border bg-card p-6 shadow-sm">
          <h1 className="mb-5 text-xl font-bold">
            {mode === "login" ? "تسجيل الدخول" : mode === "signup" ? "إنشاء حساب المالك" : "نسيت كلمة المرور"}
          </h1>
          {sent ? (
            <div className="space-y-4">
              <p className="rounded-xl bg-success-soft p-3 text-sm text-success">{sent}</p>
              <Button className="w-full" variant="outline" onClick={() => { setSent(null); setMode("login"); }}>
                العودة لتسجيل الدخول
              </Button>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <Field label="البريد الإلكتروني">
                <Input type="email" dir="ltr" className="text-start" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </Field>
              {mode !== "forgot" && (
                <Field label="كلمة المرور">
                  <Input
                    type="password"
                    dir="ltr"
                    className="text-start"
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </Field>
              )}
              <Button type="submit" size="lg" className="w-full" disabled={busy}>
                {busy && <Loader2 className="animate-spin" />}
                {mode === "login" ? "دخول" : mode === "signup" ? "إنشاء الحساب" : "إرسال رابط الاستعادة"}
              </Button>
            </form>
          )}
          {!sent && (
            <div className="mt-5 flex flex-col items-center gap-2 text-sm">
              {mode === "login" ? (
                <>
                  <button className="text-muted-foreground hover:text-foreground" onClick={() => setMode("forgot")}>
                    نسيت كلمة المرور؟
                  </button>
                  <button className="font-medium hover:underline" onClick={() => setMode("signup")}>
                    أول مرة؟ إنشاء حساب المالك
                  </button>
                </>
              ) : (
                <button className="font-medium hover:underline" onClick={() => setMode("login")}>
                  لديك حساب؟ تسجيل الدخول
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
