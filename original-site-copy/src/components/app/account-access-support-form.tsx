import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Send } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { notifyOwnerOfIssueReport } from "@/lib/push.functions";

type AccountStatus = "suspended" | "deleted";

export function AccountAccessSupportForm({ accountStatus, onBack }: { accountStatus: AccountStatus; onBack: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (accountStatus !== "deleted") return;
    let active = true;
    void supabase.auth.getUser().then(({ data }) => {
      if (!active || !data.user) return;
      setEmail(data.user.email ?? "");
      setName(
        (data.user.user_metadata?.full_name as string | undefined) ??
        (data.user.user_metadata?.name as string | undefined) ??
        "",
      );
    }).catch(() => {
      // Deleted accounts may no longer have a readable Auth profile; the user can enter contact details.
    });
    return () => { active = false; };
  }, [accountStatus]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (message.trim().length < 5) return void toast.error("اكتب تفاصيل الرسالة.");
    if (accountStatus === "deleted" && name.trim().length < 2) return void toast.error("اكتب اسمك بشكل صحيح.");
    if (accountStatus === "deleted" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return void toast.error("اكتب بريدًا إلكترونيًا صحيحًا.");

    setBusy(true);
    try {
      if (accountStatus === "suspended") {
        const { data, error } = await (supabase as any).rpc("submit_merchant_issue_report", {
          p_description: message.trim(),
          p_location: "طلب دعم بسبب إيقاف الحساب",
        });
        if (error) throw error;
        if (!data) throw new Error("لم يتم تأكيد استلام البلاغ من الخادم.");
        try { await notifyOwnerOfIssueReport({ data: { reportId: data } }); }
        catch (notificationError) { console.warn("Could not notify platform owner about suspended account report", notificationError); }
      } else {
        const { data, error } = await supabase.functions.invoke("submit-account-access-support", {
          body: {
            name: name.trim(),
            email: email.trim().toLowerCase(),
            message: message.trim(),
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
              // Keep the generic error if the Edge Function response is not JSON.
            }
          }
          throw new Error(serverMessage || error.message);
        }
        if (data?.error) throw new Error(String(data.error));
        if (typeof data?.messageId !== "string") throw new Error("لم يتم تأكيد استلام الرسالة من الخادم.");
      }
      setMessage("");
      toast.success(accountStatus === "suspended"
        ? "تم تسجيل رسالة دعم اليوم بنجاح. تقدر ترسل رسالة جديدة بعد الساعة 12:00 صباحًا."
        : "تم إرسال رسالتك إلى إدارة Net Lite.");
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
      const detail = error instanceof Error
        ? error.message
        : typeof error === "object" && error !== null && "message" in error
          ? String((error as { message?: unknown }).message ?? "تعذر إرسال الرسالة. حاول مرة أخرى.")
          : "تعذر إرسال الرسالة. حاول مرة أخرى.";
      const expectedFunction = accountStatus === "suspended" ? "submit_suspended_merchant_issue_report" : "submit-account-access-support";
      if (accountStatus === "suspended" && (detail.includes("بلاغ واحد فقط") || detail.includes("بلاغ اليوم"))) {
        toast.info("تم إرسال رسالة دعم اليوم بالفعل. تقدر ترسل رسالة جديدة بعد الساعة 12:00 صباحًا.");
      } else if (code === "PGRST202" || detail.includes(expectedFunction)) {
        toast.error("خدمة الدعم الفني لم تُفعّل على الخادم بعد. حاول لاحقًا.");
      } else {
        toast.error(detail);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-5 space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-right shadow-sm">
      <h2 className="text-base font-bold text-slate-900">التواصل مع الدعم الفني</h2>
      {accountStatus === "deleted" && (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="account-support-name">الاسم</Label>
            <Input id="account-support-name" autoComplete="name" maxLength={100} value={name} onChange={(event) => setName(event.target.value)} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="account-support-email">البريد الإلكتروني للرد عليك</Label>
            <Input id="account-support-email" type="email" dir="ltr" className="text-left" autoComplete="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} required />
          </div>
        </>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="account-support-message">رسالتك للإدارة</Label>
        <Textarea id="account-support-message" rows={4} maxLength={accountStatus === "suspended" ? 5000 : 3000} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="اكتب استفسارك أو سبب تواصلك مع الإدارة..." required />
      </div>
      <Button type="submit" className="w-full" disabled={busy || message.trim().length < 5 || (accountStatus === "deleted" && (!name.trim() || !email.trim()))}>
        <Send className="ms-2 size-4" />{busy ? "جارٍ الإرسال..." : "إرسال رسالة للدعم"}
      </Button>
      {accountStatus === "deleted" && <p className="text-xs leading-5 text-slate-500">هنستخدم البريد الإلكتروني ده للتواصل معاك بخصوص رسالتك فقط.</p>}
      <Button type="button" variant="outline" className="w-full" onClick={onBack}>رجوع</Button>
    </form>
  );
}
