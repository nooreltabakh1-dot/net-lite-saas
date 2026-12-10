import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  createOfflineProtection,
  disableOfflineProtection,
  hasOfflineProtection,
  resolveOfflineCustomerScope,
  unlockOfflineProtection,
  type OfflineCustomerScope,
} from "@/lib/offline-customer-cache";

export function OfflineSecuritySettingsPanel() {
  const queryClient = useQueryClient();
  const [scope, setScope] = useState<OfflineCustomerScope | null>(null);
  const [configured, setConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void resolveOfflineCustomerScope().then(async (resolved) => {
      if (!active) return;
      if (!resolved) { setLoading(false); return; }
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
    if (pin.length < 8) return void toast.error("رمز الحماية يجب ألا يقل عن 8 أحرف أو أرقام");
    if (!configured && pin !== confirmPin) return void toast.error("تأكيد رمز الحماية غير مطابق");
    setBusy(true);
    try {
      if (configured) {
        await unlockOfflineProtection(scope, pin);
      } else {
        await createOfflineProtection(scope, pin);
        setConfigured(true);
      }
      let persistentStorage = false;
      try { persistentStorage = (await navigator.storage?.persist?.()) === true; } catch { /* best effort */ }
      window.dispatchEvent(new Event("nl:offline-unlocked"));
      setPin("");
      setConfirmPin("");
      await queryClient.invalidateQueries({ queryKey: ["customers"] });
      toast.success(configured
        ? "تم فتح البيانات المحلية المشفرة"
        : persistentStorage ? "تم تفعيل تشفير البيانات المحلية وحماية تخزينها" : "تم تفعيل تشفير البيانات المحلية");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إعداد حماية البيانات");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    if (!scope) return;
    setBusy(true);
    try {
      await disableOfflineProtection(scope);
      setConfigured(false);
      setPin("");
      setConfirmPin("");
      toast.success("تم إيقاف التشفير الاختياري وحذف النسخة المحلية المشفرة من هذا الجهاز");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إيقاف حماية البيانات");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return null;

  return (
    <section className="space-y-3 border-t pt-4" dir="rtl">
      <div className="font-semibold">تشفير بيانات العملاء المحفوظة دون إنترنت</div>
      <p className="text-sm text-muted-foreground">
        ميزة اختيارية تمامًا. لو لم تفعّلها، لن يطلب منك الموقع أي رمز، وسيستمر استخدام الموقع بالإنترنت بشكل طبيعي.
        عند تفعيلها، تُشفّر نسخة العملاء والعمليات المحلية على هذا الجهاز فقط.
      </p>
      {!scope ? (
        <p className="text-xs text-muted-foreground">سجّل الدخول إلى حساب التاجر لإدارة هذه الميزة.</p>
      ) : (
        <>
          <p className="text-sm">{configured ? "الحماية مفعّلة على هذا الجهاز." : "الحماية غير مفعّلة."}</p>
          <form onSubmit={submit} className="space-y-3">
            <input
              type="password"
              autoComplete="new-password"
              value={pin}
              onChange={(event) => setPin(event.target.value)}
              minLength={8}
              required
              placeholder={configured ? "أدخل رمزك لفتح البيانات المحلية" : "أنشئ رمزًا (8 أحرف أو أرقام على الأقل)"}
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
                {busy ? "جارٍ التنفيذ..." : configured ? "فتح البيانات المحلية" : "تفعيل التشفير الاختياري"}
              </Button>
              {configured && (
                <Button type="button" variant="outline" disabled={busy} onClick={() => void disable()}>
                  إيقاف التشفير وحذف النسخة المحلية
                </Button>
              )}
            </div>
          </form>
          <p className="text-xs leading-5 text-muted-foreground">
            الرمز لا يُحفظ ولا يُرسل إلى الخادم. إذا نسيته فلن يمكن استعادة النسخة المحلية المشفرة، لكن بياناتك الأصلية على الخادم لا تتأثر.
            لا يمكن إيقاف الميزة أثناء وجود عمليات محلية تنتظر المزامنة.
          </p>
        </>
      )}
    </section>
  );
}
