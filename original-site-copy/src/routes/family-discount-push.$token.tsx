import { useEffect, useState } from "react";
import { createFileRoute, useParams } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { BellRing, CheckCircle2, Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/app/logo";
import { getPushPublicKey } from "@/lib/push.functions";
import {
  getFamilyDiscountPushActivationInfo,
  saveFamilyDiscountPushSubscription,
} from "@/lib/family-discount-push.functions";

export const Route = createFileRoute("/family-discount-push/$token")({
  head: () => ({ meta: [
    { title: "تفعيل تذكير انتهاء الخصم | Net Lite" },
    { name: "robots", content: "noindex,nofollow" },
  ] }),
  component: FamilyDiscountPushActivationPage,
});

function decodeKey(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

function FamilyDiscountPushActivationPage() {
  const { token } = useParams({ from: "/family-discount-push/$token" });
  const getInfo = useServerFn(getFamilyDiscountPushActivationInfo);
  const getPublicKey = useServerFn(getPushPublicKey);
  const saveSubscription = useServerFn(saveFamilyDiscountPushSubscription);
  const [info, setInfo] = useState<{ businessName: string; customerName: string; groupName: string; expiryDate: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let active = true;
    void getInfo({ data: { token } }).then((result) => {
      if (active) setInfo(result);
    }).catch(() => {
      if (active) setError("رابط التفعيل غير صالح أو انتهت صلاحيته. اطلب رابطًا جديدًا من التاجر.");
    });
    return () => { active = false; };
  }, [getInfo, token]);

  async function activate() {
    if (busy || !info) return;
    setBusy(true);
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        throw new Error("المتصفح لا يدعم إشعارات المواقع. جرّب Chrome على أندرويد.");
      }
      if (Notification.permission === "denied") throw new Error("إذن الإشعارات مرفوض. افتح إعدادات الموقع في المتصفح واسمح بالإشعارات.");
      const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      if (permission !== "granted") throw new Error("لازم تسمح بالإشعارات علشان توصلك تذكيرات انتهاء الخصم.");
      const publicKey = await getPublicKey();
      if (!publicKey) throw new Error("إعدادات الإشعارات غير مكتملة حاليًا. تواصل مع التاجر.");
      const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription()
        ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decodeKey(publicKey) as BufferSource });
      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) throw new Error("تعذر قراءة بيانات الإشعارات من الجهاز.");
      await saveSubscription({ data: { token, endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } } });
      setDone(true);
      toast.success("تم تفعيل تذكيرات انتهاء الخصم على موبايلك");
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "تعذر تفعيل الإشعارات");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main dir="rtl" className="flex min-h-screen items-center justify-center bg-background px-4 py-8">
      <div className="w-full max-w-md space-y-5 rounded-2xl border bg-card p-6 text-center shadow-sm">
        <div className="flex justify-center"><Logo /></div>
        {error ? (
          <div className="space-y-3">
            <ShieldCheck className="mx-auto size-10 text-muted-foreground" />
            <h1 className="text-xl font-bold">تعذر فتح رابط التفعيل</h1>
            <p className="text-sm text-muted-foreground">{error}</p>
          </div>
        ) : !info ? (
          <div className="space-y-3 py-8"><Loader2 className="mx-auto size-8 animate-spin" /><p className="text-sm text-muted-foreground">جارٍ التحقق من رابط التفعيل...</p></div>
        ) : done ? (
          <div className="space-y-3 py-4">
            <CheckCircle2 className="mx-auto size-12 text-success" />
            <h1 className="text-xl font-bold">تم تفعيل الإشعارات</h1>
            <p className="text-sm text-muted-foreground">هيوصلك إشعار يومي قبل انتهاء خصم خط {info.groupName} خلال آخر 5 أيام، وكمان يوم انتهاء الخصم.</p>
          </div>
        ) : (
          <div className="space-y-4">
            <BellRing className="mx-auto size-11 text-primary" />
            <h1 className="text-xl font-bold">فعّل تذكير انتهاء الخصم</h1>
            <p className="text-sm text-muted-foreground">{info.businessName} بيبعتلك تذكير على الموبايل بموعد انتهاء خصم خط العائلة.</p>
            <div className="rounded-xl bg-muted p-4 text-right text-sm">
              <p><span className="text-muted-foreground">العميل:</span> {info.customerName}</p>
              <p className="mt-1"><span className="text-muted-foreground">الخط:</span> {info.groupName}</p>
              <p className="mt-1"><span className="text-muted-foreground">انتهاء الخصم:</span> {info.expiryDate}</p>
            </div>
            <Button className="w-full" size="lg" onClick={() => void activate()} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <BellRing />}
              السماح بإشعارات الموبايل
            </Button>
            <p className="text-xs text-muted-foreground">التفعيل مرة واحدة من نفس الموبايل. مش محتاج تعمل حساب أو تسجل دخول.</p>
          </div>
        )}
      </div>
    </main>
  );
}
