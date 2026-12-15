import { useEffect, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/app/common";
import { Logo } from "@/components/app/logo";
import { getPushPublicKey, notifyOwnerOfNewApplication } from "@/lib/push.functions";
import { markAppReady } from "@/lib/app-ready";
import { AccountAccessSupportForm } from "@/components/app/account-access-support-form";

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
  if (/Password should be/i.test(m)) return "كلمة المرور ضعيفة، استخدم 8 أحرف على الأقل.";
  if (/rate limit/i.test(m)) return "محاولات كثيرة، انتظر قليلًا ثم حاول.";
  if (/fetch|network|offline|timeout/i.test(m)) return "تعذر الاتصال بخدمة تسجيل الدخول. افحص الإنترنت وحاول مرة أخرى.";
  if (/email.*not.*found|user.*not.*found/i.test(m)) return "لا يوجد حساب مسجل بهذا البريد الإلكتروني.";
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
  const [deletedAccountNotice, setDeletedAccountNotice] = useState<string | null>(null);
  const [showDeletedSupport, setShowDeletedSupport] = useState(false);
  useEffect(() => {
    markAppReady();
    try {
      const saved = localStorage.getItem("nl-account-deleted");
      if (saved === "storage_pending" || saved === "auth_pending" || saved === "completed") setDeletedAccountNotice(saved);
    } catch { /* Storage may be unavailable. */ }
  }, []);

  const { redirect } = Route.useSearch();
  const navigate = useNavigate();
  const [mode, setMode] = useState<"login" | "request" | "forgot">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [contactName, setContactName] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [pendingApplicationId, setPendingApplicationId] = useState<string | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);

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
        try { localStorage.removeItem("nl-account-deleted"); } catch { /* Storage may be unavailable. */ }
        navigate({ href: safeRedirect(redirect), replace: true });
      } else if (mode === "request") {
        if (contactName.trim().length < 2) return void toast.error("اكتب اسمك بشكل صحيح");
        if (businessName.trim().length < 2) return void toast.error("اكتب اسم النشاط");
        const { data, error } = await supabase.functions.invoke("submit-tenant-application", {
          body: {
            contactName: contactName.trim(),
            businessName: businessName.trim(),
            email: em,
            phone: phone.trim(),
            notes: notes.trim(),
          },
        });
        if (error) {
          const response = (error as { context?: Response }).context;
          let serverMessage = "";
          if (response && typeof response.clone === "function") {
            try {
              const details = await response.clone().json() as { error?: unknown };
              if (typeof details.error === "string") serverMessage = details.error;
            } catch {
              // Keep the generic error when the server response is not JSON.
            }
          }
          throw new Error(serverMessage || error.message);
        }
        const applicationId = data?.applicationId;
        if (data?.error) throw new Error(String(data.error));
        if (typeof applicationId !== "string") throw new Error("لم يتم استلام رقم الطلب من الخادم.");
        try { await notifyOwnerOfNewApplication({ data: { applicationId } }); }
        catch (notificationError) { console.warn("Could not notify platform owner about application", notificationError); }
        setPendingApplicationId(applicationId);
        setPushEnabled(false);
        setSent("وصل طلبك بنجاح. هنراجع بياناتك، ولو تمت الموافقة هنتواصل معاك على البريد الإلكتروني.");
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(em, { redirectTo: `${window.location.origin}/reset-password?flow=recovery` });
        if (error) return void toast.error(authErr(error.message));
        setSent("إذا كان البريد مسجلًا ستصلك رسالة لإعادة تعيين كلمة المرور.");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error ?? "");
      const code = typeof error === "object" && error !== null && "code" in error
        ? String((error as { code?: unknown }).code ?? "")
        : "";
      console.error("Authentication flow failed", { mode, code, message });
      if (mode === "request") {
        if (/تجاوز عدد المحاولات|يوجد طلب سابق بهذا البريد|تعذر التحقق من مصدر الطلب|تعذر التحقق من عدد المحاولات/.test(message)) {
          toast.error(message);
        } else if (code === "23505") {
          toast.error("البريد الإلكتروني ده سبق تقديم طلب انضمام به. مسموح بطلب واحد فقط لكل بريد.");
        } else if (code === "22023") {
          toast.error(message);
        } else if (code === "PGRST202" || /submit_tenant_application/i.test(message)) {
          toast.error("خدمة طلبات الانضمام بتتحدث. حاول مرة أخرى بعد قليل.");
        } else if (/fetch|network|offline|timeout/i.test(message)) {
          toast.error("تعذر الاتصال بالخادم. افحص الإنترنت وحاول مرة أخرى.");
        } else {
          toast.error("تعذر إرسال الطلب حاليًا. حاول مرة أخرى، ولو استمرت المشكلة تواصل مع الإدارة.");
        }
      } else {
        toast.error(authErr(message));
      }
    } finally {
      setBusy(false);
    }
  }

  async function enableApplicationPush() {
    if (!pendingApplicationId || pushBusy || pushEnabled) return;
    if (!("Notification" in window) || !("serviceWorker" in navigator) || !window.isSecureContext) {
      toast.error("الإشعارات غير مدعومة في المتصفح الحالي. تقدر تكمل طلبك عادي.");
      return;
    }
    setPushBusy(true);
    let pushStage = "طلب إذن الإشعارات";
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        toast.info("لم يتم تفعيل الإشعارات. تقدر تتابع طلبك من البريد الإلكتروني.");
        return;
      }

      pushStage = "تجهيز التطبيق على الجهاز";
      const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      if (!registration.pushManager) {
        throw new Error("المتصفح لا يدعم إشعارات Push على هذا الجهاز.");
      }

      pushStage = "تحميل مفتاح الإشعارات";
      const publicKey = await getPushPublicKey();
      if (!publicKey) throw new Error("مفتاح الإشعارات العام غير متاح على الخادم.");
      const encodedKey = publicKey.replace(/-/g, "+").replace(/_/g, "/");
      const paddedKey = encodedKey + "=".repeat((4 - encodedKey.length % 4) % 4);
      const applicationServerKey = Uint8Array.from(atob(paddedKey), (character) => character.charCodeAt(0));
      if (applicationServerKey.length !== 65 || applicationServerKey[0] !== 4) {
        throw new Error("إعداد مفتاح الإشعارات غير صحيح على الخادم.");
      }

      pushStage = "إنشاء اشتراك الإشعارات على الجهاز";
      const existing = await registration.pushManager.getSubscription();
      const subscription = existing ?? await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      });
      const payload = subscription.toJSON();
      if (!payload.endpoint || !payload.keys?.p256dh || !payload.keys?.auth) {
        throw new Error("بيانات اشتراك الإشعارات غير مكتملة.");
      }

      pushStage = "حفظ اشتراك الإشعارات";
      const { data, error } = await supabase.functions.invoke("register-application-push", {
        body: { applicationId: pendingApplicationId, subscription: payload },
      });
      if (error) {
        const response = (error as { context?: Response }).context;
        let serverMessage = "";
        if (response && typeof response.clone === "function") {
          try {
            const details = await response.clone().json() as { error?: unknown };
            if (typeof details.error === "string") serverMessage = details.error;
          } catch {
            // Keep the generic, user-safe error when the server response is not JSON.
          }
        }
        console.error("Application push registration request failed", {
          status: response?.status,
          message: error.message,
          serverMessage,
        });
        throw new Error(serverMessage || "تعذر حفظ اشتراك الإشعارات على الخادم. جرّب مرة أخرى.");
      }
      if (data?.error) throw new Error(String(data.error));
      setPushEnabled(true);
      toast.success("تم تفعيل إشعارات قبول الطلب على هذا الجهاز.");
    } catch (error) {
      const detail = error instanceof Error ? error.message : "خطأ غير معروف";
      console.warn("Could not enable application push notifications", { stage: pushStage, detail });
      toast.error(`تعذر ${pushStage}: ${detail}. تقدر تكمل طلبك عادي.`);
    } finally {
      setPushBusy(false);
    }
  }

  if (deletedAccountNotice) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-white px-4 py-8 text-slate-900" dir="rtl">
        <div className="w-full max-w-lg">
          <div className="mb-5 flex justify-center"><Logo size="lg" /></div>
          <div className="rounded-3xl border border-slate-200 bg-white p-5 text-center shadow-sm sm:p-7">
            <h1 className="text-xl font-bold">{deletedAccountNotice === "completed" ? "تم حذف حسابك نهائيًا" : "الحذف النهائي للحساب قيد التنفيذ"}</h1>
            <p className="mt-2 text-sm leading-7 text-slate-600">{deletedAccountNotice === "completed" ? "الحساب ده لم يعد متاحًا لتسجيل الدخول. لو محتاج استفسار أو مراجعة، ابعت رسالة لإدارة المنصة من خلال الدعم المستقل." : "بدأت عملية حذف الحساب وتم إيقاف مساحة النشاط. تقدر تتواصل مع إدارة المنصة من خلال الدعم المستقل."}</p>
            {showDeletedSupport ? (
              <AccountAccessSupportForm accountStatus="deleted" onBack={() => setShowDeletedSupport(false)} />
            ) : (
              <>
                <Button className="mt-5 w-full" onClick={() => setShowDeletedSupport(true)}>الدعم الفني</Button>
                <Button className="mt-2 w-full" variant="outline" onClick={() => {
                  try { localStorage.removeItem("nl-account-deleted"); } catch { /* Storage may be unavailable. */ }
                  setDeletedAccountNotice(null);
                }}>
                  تسجيل الدخول بحساب آخر
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  const isRequest = mode === "request";
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-2 text-center">
          <Logo size="lg" />
          <p className="text-sm text-muted-foreground">لوحة التحكم الخاصة بصاحب النشاط</p>
        </div>
        <div className="rounded-3xl border bg-card p-6 shadow-sm">
          <h1 className="mb-5 text-xl font-bold">
            {mode === "login" ? "تسجيل الدخول" : isRequest ? "طلب الانضمام إلى Net Lite" : "نسيت كلمة المرور"}
          </h1>
          {sent ? (
            <div className="space-y-4">
              <p className="rounded-xl bg-success-soft p-3 text-sm text-success">{sent}</p>
              {pendingApplicationId && (
                <div className="space-y-2">
                  <Button className="w-full" variant="outline" disabled={pushBusy || pushEnabled} onClick={() => void enableApplicationPush()}>
                    {pushBusy ? "جارٍ تفعيل الإشعارات..." : pushEnabled ? "تم تفعيل إشعارات قبول الطلب" : "تفعيل إشعارات قبول الطلب"}
                  </Button>
                  <p className="text-xs text-muted-foreground">اضغط للسماح بإشعارات الموقع. لو رفضت، هنفضل نتواصل معاك على البريد الإلكتروني.</p>
                </div>
              )}
              <Button className="w-full" variant="outline" onClick={() => { setSent(null); setPendingApplicationId(null); setPushEnabled(false); setMode("login"); }}>
                العودة لتسجيل الدخول
              </Button>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              {isRequest && (
                <>
                  <Field label="اسمك">
                    <Input autoComplete="name" value={contactName} onChange={(e) => setContactName(e.target.value)} />
                  </Field>
                  <Field label="اسم النشاط التجاري">
                    <Input value={businessName} onChange={(e) => setBusinessName(e.target.value)} />
                  </Field>
                </>
              )}
              <Field label="البريد الإلكتروني">
                <Input type="email" dir="ltr" className="text-start" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </Field>
              {isRequest && (
                <>
                  <Field label="رقم الهاتف أو واتساب">
                    <Input type="tel" dir="ltr" className="text-start" value={phone} onChange={(e) => setPhone(e.target.value)} />
                  </Field>
                  <Field label="ملاحظات إضافية (اختياري)">
                    <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="عرفنا باختصار طبيعة نشاطك..." />
                  </Field>
                  <p className="text-xs text-muted-foreground">إرسال الطلب لا ينشئ حسابًا تلقائيًا. دخول المنصة متاح بعد مراجعة الطلب والموافقة عليه.</p>
                </>
              )}
              {mode !== "forgot" && !isRequest && (
                <Field label="كلمة المرور">
                  <Input type="password" dir="ltr" className="text-start" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                </Field>
              )}
              <Button type="submit" size="lg" className="w-full" disabled={busy}>
                {busy && <Loader2 className="animate-spin" />}
                {mode === "login" ? "دخول" : isRequest ? "إرسال طلب الانضمام" : "إرسال رابط الاستعادة"}
              </Button>
            </form>
          )}
          {!sent && (
            <div className="mt-5 flex flex-col items-center gap-2 text-sm">
              {mode === "login" ? (
                <>
                  <button className="text-muted-foreground hover:text-foreground" onClick={() => setMode("forgot")}>نسيت كلمة المرور؟</button>
                  <button className="font-medium hover:underline" onClick={() => setMode("request")}>طلب الانضمام كتاجر جديد</button>
                </>
              ) : (
                <button className="font-medium hover:underline" onClick={() => setMode("login")}>لديك حساب؟ تسجيل الدخول</button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
