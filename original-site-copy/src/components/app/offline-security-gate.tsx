import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  createOfflineProtection,
  hasOfflineProtection,
  resolveOfflineCustomerScope,
  unlockOfflineProtection,
  type OfflineCustomerScope,
} from "@/lib/offline-customer-cache";

export function OfflineSecurityGate() {
  const queryClient = useQueryClient();
  const [scope, setScope] = useState<OfflineCustomerScope | null>(null);
  const [configured, setConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let active = true;
    void resolveOfflineCustomerScope().then(async (resolved) => {
      if (!active || !resolved) return;
      const exists = await hasOfflineProtection(resolved);
      if (!active) return;
      setScope(resolved);
      setConfigured(exists);
      setLoading(false);
    }).catch(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!scope) return;
    if (pin.length < 8) {
      toast.error("رمز الحماية يجب ألا يقل عن 8 أحرف أو أرقام");
      return;
    }
    if (!configured && pin !== confirmPin) {
      toast.error("تأكيد رمز الحماية غير مطابق");
      return;
    }
    setBusy(true);
    try {
      if (configured) await unlockOfflineProtection(scope, pin);
      else await createOfflineProtection(scope, pin);
      // Ask the browser to protect the encrypted IndexedDB snapshot and queue from
      // automatic storage eviction. This is best-effort and never blocks unlocking.
      let persistentStorage = false;
      try {
        persistentStorage = (await navigator.storage?.persist?.()) === true;
      } catch {
        // Browsers may not expose or grant persistent storage.
      }
      setConfigured(true);
      setDismissed(true);
      window.dispatchEvent(new Event("nl:offline-unlocked"));
      setPin("");
      setConfirmPin("");
      await queryClient.invalidateQueries({ queryKey: ["customers"] });
      toast.success(
        persistentStorage
          ? (configured ? "تم فتح البيانات المحلية المشفرة وحماية تخزينها" : "تم إعداد حماية البيانات المحلية وحماية تخزينها")
          : (configured ? "تم فتح البيانات المحلية المشفرة" : "تم إعداد حماية البيانات المحلية"),
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إعداد حماية البيانات");
    } finally {
      setBusy(false);
    }
  }

  if (loading || !scope || dismissed) return null;

  return (
    <section className="mb-4 rounded-2xl border border-primary/30 bg-card p-4 shadow-sm" dir="rtl">
      <div className="mb-2 text-sm font-bold">
        {configured ? "افتح بياناتك المحفوظة بأمان" : "فعّل حماية البيانات دون إنترنت"}
      </div>
      <p className="mb-3 text-xs leading-6 text-muted-foreground">
        {configured
          ? "أدخل رمز الحماية لفك تشفير بيانات العملاء المحفوظة على هذا الجهاز. لا يتم إرسال الرمز إلى الخادم."
          : "اختر رمزًا من 8 أحرف أو أرقام على الأقل. سيُستخدم لتشفير بيانات العملاء على هذا الجهاز فقط، ولن يُحفظ الرمز أو يُرسل إلى الخادم."}
      </p>
      <form onSubmit={submit} className="space-y-3">
        <input
          type="password"
          autoComplete="new-password"
          value={pin}
          onChange={(event) => setPin(event.target.value)}
          minLength={8}
          required
          placeholder="رمز الحماية (8 أحرف أو أرقام على الأقل)"
          className="w-full rounded-xl border bg-background px-3 py-3 text-sm outline-none focus:ring-2 focus:ring-primary"
        />
        {!configured && (
          <input
            type="password"
            autoComplete="new-password"
            value={confirmPin}
            onChange={(event) => setConfirmPin(event.target.value)}
            minLength={8}
            required
            placeholder="أعد كتابة رمز الحماية"
            className="w-full rounded-xl border bg-background px-3 py-3 text-sm outline-none focus:ring-2 focus:ring-primary"
          />
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>
            {busy ? "جارٍ التحقق..." : configured ? "فتح البيانات" : "تفعيل الحماية"}
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setDismissed(true)}>
            لاحقًا
          </Button>
        </div>
      </form>
      <p className="mt-3 text-[11px] leading-5 text-muted-foreground">تنبيه مهم: إذا نسيت الرمز فلن يمكن استعادة النسخة المحلية المشفرة؛ ستظل بياناتك الأصلية على الخادم كما هي.</p>
    </section>
  );
}
