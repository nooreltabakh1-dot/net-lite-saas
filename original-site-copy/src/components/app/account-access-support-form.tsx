import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Send } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";

type AccountStatus = "suspended" | "deleted";

export function AccountAccessSupportForm({ accountStatus, onBack }: { accountStatus: AccountStatus; onBack: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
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
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (name.trim().length < 2) return void toast.error("اكتب اسمك بشكل صحيح.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return void toast.error("اكتب بريدًا إلكترونيًا صحيحًا.");
    if (message.trim().length < 5) return void toast.error("اكتب تفاصيل الرسالة.");
    setBusy(true);
    try {
      const { data, error } = await (supabase as any).rpc("submit_account_access_support", {
        p_name: name.trim(),
        p_email: email.trim().toLowerCase(),
        p_message: message.trim(),
        p_account_status: accountStatus,
      });
      if (error) throw error;
      if (!data) throw new Error("لم يتم تأكيد استلام الرسالة من الخادم.");
      setMessage("");
      toast.success("تم إرسال رسالتك إلى إدارة Net Lite.");
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
      const detail = error instanceof Error ? error.message : "تعذر إرسال الرسالة. حاول مرة أخرى.";
      if (code === "PGRST202" || /submit_account_access_support/i.test(detail)) {
        toast.error("خدمة الدعم الفني لم تُفعّل على الخادم بعد. حاول لاحقًا أو سجّل الخروج.");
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
      <div className="space-y-1.5">
        <Label htmlFor="account-support-name">الاسم</Label>
        <Input id="account-support-name" autoComplete="name" maxLength={100} value={name} onChange={(event) => setName(event.target.value)} required />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="account-support-email">البريد الإلكتروني للرد عليك</Label>
        <Input id="account-support-email" type="email" dir="ltr" className="text-left" autoComplete="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} required />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="account-support-message">رسالتك للإدارة</Label>
        <Textarea id="account-support-message" rows={4} maxLength={3000} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="اكتب استفسارك أو سبب تواصلك مع الإدارة..." required />
      </div>
      <Button type="submit" className="w-full" disabled={busy || !name.trim() || !email.trim() || message.trim().length < 5}>
        <Send className="ms-2 size-4" />{busy ? "جارٍ الإرسال..." : "إرسال رسالة للدعم"}
      </Button>
      <p className="text-xs leading-5 text-slate-500">هنستخدم البريد الإلكتروني ده للتواصل معاك بخصوص رسالتك فقط.</p>
      <Button type="button" variant="outline" className="w-full" onClick={onBack}>رجوع</Button>
    </form>
  );
}
