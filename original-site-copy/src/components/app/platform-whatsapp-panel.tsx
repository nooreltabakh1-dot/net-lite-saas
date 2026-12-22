/**
 * Owner settings → "رابط الواتساب".
 *
 * The platform's own WhatsApp connection (a separate Omdaa session from every
 * merchant's), the number that owner alerts go to, one on/off switch per
 * notification type, and the log of every send.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { CheckCircle2, Loader2, LogOut, RefreshCw, Send, Smartphone, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Field, Loading, Pill } from "@/components/app/common";
import { formatDateTime } from "@/lib/rules";
import { digitsOnly } from "@/lib/numeric-input";
import {
  connectPlatformWhatsApp,
  disconnectPlatformWhatsAppConnection,
  getPlatformWhatsAppOverview,
  refreshPlatformWhatsAppStatus,
  savePlatformWhatsAppOwnerPhone,
  sendPlatformWhatsAppTest,
  setPlatformWhatsAppTypeEnabled,
} from "@/lib/platform-whatsapp.functions";

const statusTone: Record<string, "success" | "warning" | "destructive"> = {
  sent: "success",
  skipped: "warning",
  failed: "destructive",
};
const statusLabel: Record<string, string> = { sent: "تم الإرسال", skipped: "لم يُرسل", failed: "فشل" };

export function PlatformWhatsAppPanel() {
  const queryClient = useQueryClient();
  const overviewFn = useServerFn(getPlatformWhatsAppOverview);
  const connectFn = useServerFn(connectPlatformWhatsApp);
  const refreshFn = useServerFn(refreshPlatformWhatsAppStatus);
  const disconnectFn = useServerFn(disconnectPlatformWhatsAppConnection);
  const savePhoneFn = useServerFn(savePlatformWhatsAppOwnerPhone);
  const toggleFn = useServerFn(setPlatformWhatsAppTypeEnabled);
  const testFn = useServerFn(sendPlatformWhatsAppTest);

  const [qr, setQr] = useState("");
  const [phone, setPhone] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [testTo, setTestTo] = useState("");

  const overview = useQuery({ queryKey: ["platform-wa-overview"], queryFn: () => overviewFn(), staleTime: 15_000 });
  const data = overview.data;
  const ownerPhone = phone ?? data?.ownerAlertPhone ?? "";

  const refreshAll = async () => {
    await overview.refetch();
  };

  const connect = useMutation({
    mutationFn: () => connectFn(),
    onSuccess: async (result) => {
      setQr(result.qr);
      toast.success("تم تجهيز رمز QR؛ امسحه من واتساب على الرقم الذي سترسل منه المنصة");
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر تجهيز رمز الربط"),
  });

  const refreshStatus = useMutation({
    mutationFn: () => refreshFn(),
    onSuccess: async (status) => {
      if (status.connected) setQr("");
      toast[status.connected ? "success" : "info"](status.connected
        ? "واتساب المنصة متصل" + (status.phone ? " · +" + status.phone : "")
        : status.error || "لم يتم الربط بعد");
      await refreshAll();
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر فحص حالة الاتصال"),
  });

  const disconnect = useMutation({
    mutationFn: () => disconnectFn(),
    onSuccess: async () => {
      setQr("");
      toast.success("تم فصل واتساب المنصة");
      await refreshAll();
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر فصل واتساب"),
  });

  const savePhone = useMutation({
    mutationFn: () => savePhoneFn({ data: { phone: ownerPhone.trim() } }),
    onSuccess: async () => {
      setPhone(null);
      toast.success("تم حفظ رقم تنبيهات المالك");
      await refreshAll();
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر حفظ الرقم"),
  });

  const toggleType = useMutation({
    mutationFn: (input: { key: string; enabled: boolean }) => toggleFn({ data: input }),
    onSuccess: async () => {
      await refreshAll();
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر حفظ التبديل"),
  });

  const sendTest = useMutation({
    mutationFn: () => testFn({ data: { to: testTo.trim() } }),
    onSuccess: async () => {
      toast.success("تم إرسال رسالة الاختبار");
      await refreshAll();
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر إرسال رسالة الاختبار"),
  });

  if (overview.isLoading) return <Loading label="جارٍ تحميل إعدادات واتساب..." />;
  if (overview.error) {
    return (
      <p className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive">
        {overview.error instanceof Error ? overview.error.message : "تعذر تحميل إعدادات واتساب"}
      </p>
    );
  }

  const connected = data?.connectionStatus === "connected";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/60 p-3 text-sm">
        <span className={connected ? "flex items-center gap-2 font-semibold text-success" : "flex items-center gap-2 font-semibold text-destructive"}>
          {connected ? <CheckCircle2 className="size-4" /> : <XCircle className="size-4" />}
          {connected
            ? "متصل" + (data?.connectedName ? " · " + data.connectedName : "") + (data?.connectedPhone ? " · +" + data.connectedPhone : "")
            : data?.hasSession ? "غير متصل — امسح رمز QR" : "لم يتم ربط رقم واتساب للمنصة"}
        </span>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={refreshStatus.isPending} onClick={() => refreshStatus.mutate()}>
            <RefreshCw className={refreshStatus.isPending ? "animate-spin" : ""} /> تحديث الحالة
          </Button>
          {!connected && (
            <Button size="sm" disabled={connect.isPending} onClick={() => connect.mutate()}>
              {connect.isPending ? <Loader2 className="animate-spin" /> : <Smartphone />} {data?.hasSession ? "عرض / تحديث رمز QR" : "ربط رقم واتساب المنصة"}
            </Button>
          )}
          {connected && (
            <Button size="sm" variant="destructive" disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>
              {disconnect.isPending ? <Loader2 className="animate-spin" /> : <LogOut />} فصل واتساب
            </Button>
          )}
        </div>
      </div>

      {!data?.hasKey && (
        <p className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive">
          خدمة واتساب غير متاحة حاليًا على الخادم. تواصل مع الدعم.
        </p>
      )}

      {!!qr && !connected && (
        <div className="flex flex-col items-center gap-3 rounded-xl border p-4 text-center">
          <p className="text-sm font-semibold">رمز QR — امسحه من واتساب على رقم المنصة</p>
          <img src={qr} alt="رمز QR لربط واتساب المنصة" className="h-64 w-64 rounded-lg object-contain" />
          <Button size="sm" variant="outline" disabled={connect.isPending} onClick={() => connect.mutate()}>
            <RefreshCw /> تحديث رمز QR
          </Button>
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
        <Field label="رقم استقبال تنبيهات المالك" info="الرقم الذي تصل عليه تنبيهات المنصة: طلبات الانضمام وبلاغات المشاكل.">
          <Input inputMode="tel" dir="ltr" className="text-start" placeholder="01xxxxxxxxx" value={ownerPhone}
            onChange={(event) => setPhone(digitsOnly(event.target.value))} />
        </Field>
        <Button variant="outline" disabled={savePhone.isPending || phone === null} onClick={() => savePhone.mutate()}>
          {savePhone.isPending ? <Loader2 className="animate-spin" /> : null} حفظ الرقم
        </Button>
      </div>

      <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
        <Field label="إرسال رسالة اختبار" info="يتأكد أن اتصال واتساب المنصة يرسل فعلًا. لا يمس أي بيانات تجار.">
          <Input inputMode="tel" dir="ltr" className="text-start" placeholder="01xxxxxxxxx" value={testTo}
            onChange={(event) => setTestTo(digitsOnly(event.target.value))} />
        </Field>
        <Button variant="outline" disabled={sendTest.isPending || !connected || testTo.trim().length < 10} onClick={() => sendTest.mutate()}>
          {sendTest.isPending ? <Loader2 className="animate-spin" /> : <Send />} إرسال
        </Button>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-semibold">تشغيل وإيقاف كل نوع رسالة</p>
        <p className="text-xs text-muted-foreground">الإيقاف هنا يخص رسائل الواتساب فقط؛ الإشعارات داخل الموقع وإشعارات الموبايل تفضل زي ما هي.</p>
        {(data?.templates ?? []).map((template) => {
          const enabled = data?.enabledTypes?.[template.key] !== false;
          return (
            <label key={template.key} className="flex items-center justify-between gap-3 rounded-xl border p-3">
              <span className="text-sm">
                <span className="flex flex-wrap items-center gap-1.5 font-medium">
                  {template.title}
                  <Pill tone={template.audience === "owner" ? "warning" : "muted"}>{template.audience === "owner" ? "للمالك" : "للتاجر"}</Pill>
                </span>
                <span className="block text-xs text-muted-foreground">{template.description}</span>
              </span>
              <Switch
                checked={enabled}
                disabled={toggleType.isPending}
                onCheckedChange={(value) => toggleType.mutate({ key: template.key, enabled: value })}
              />
            </label>
          );
        })}
      </div>

      <div className="space-y-2">
        <p className="text-sm font-semibold">سجل آخر الرسائل</p>
        <p className="text-xs text-muted-foreground">كل محاولة إرسال مسجلة بنوعها والمستلم والحالة والخطأ إن وجد.</p>
        {!(data?.sends ?? []).length ? (
          <p className="rounded-xl bg-muted/60 p-3 text-sm text-muted-foreground">لم تُرسل أي رسالة بعد.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-xs">
              <thead className="bg-muted/60 text-start">
                <tr>
                  <th className="p-2 text-start">الوقت</th>
                  <th className="p-2 text-start">النوع</th>
                  <th className="p-2 text-start">المستلم</th>
                  <th className="p-2 text-start">الحالة</th>
                  <th className="p-2 text-start">الخطأ</th>
                </tr>
              </thead>
              <tbody>
                {(data?.sends ?? []).map((row) => (
                  <tr key={row.id} className="border-t">
                    <td className="p-2 whitespace-nowrap">{formatDateTime(row.created_at)}</td>
                    <td className="p-2">{row.template_key}</td>
                    <td className="p-2" dir="ltr">{row.recipient_phone || "—"}</td>
                    <td className="p-2"><Pill tone={statusTone[row.status] ?? "muted"}>{statusLabel[row.status] ?? row.status}</Pill></td>
                    <td className="p-2 text-muted-foreground">{row.error || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
