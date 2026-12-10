import { useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Upload, User, MessageSquare, Building2, ShieldCheck, Loader2, KeyRound, FileJson, MessageCircle, CheckCircle2, XCircle, RefreshCw, Send, Smartphone, UserCheck, UserX, Bell } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { whatsappStatus } from "@/lib/whatsapp.functions";
import { getPushPublicKey, getPushSubscriptionState, savePushSubscription, setPushSubscriptionEnabled } from "@/lib/push.functions";
import { useWhatsApp } from "@/components/app/use-whatsapp";
import { formatDateTime } from "@/lib/rules";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Card, Field, Loading, PageHeader, Pill } from "@/components/app/common";
import { ConfirmDialog } from "@/components/app/confirm";
import { useRun } from "@/components/app/use-run";
import { arabicError, refreshData, settingsQuery } from "@/lib/data";
import { importBackup, saveSettings } from "@/lib/actions";
import { parseCSV } from "@/lib/csv";
import { DEFAULT_BOOKING_TEMPLATE } from "@/lib/messages";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({ meta: [{ title: "الإعدادات | Net Lite" }, { name: "description", content: "الإعدادات وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "الإعدادات | Net Lite" }, { property: "og:description", content: "الإعدادات وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: SettingsPage,
});

function Section({ icon: Icon, title, children }: { icon: typeof User; title: string; children: React.ReactNode }) {
  return (
    <Card className="space-y-4">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <Icon className="size-5" /> {title}
      </h2>
      {children}
    </Card>
  );
}

type Payload = Record<string, unknown[]>;
const LABELS: Record<string, string> = { packages: "الباقات", groups: "المجموعات", customers: "العملاء", subscriptions: "الاشتراكات", invoices: "الفواتير" };

async function fetchTable(table: "customers" | "subscriptions" | "invoices" | "packages" | "family_groups") {
  const out: unknown[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select("*").range(from, from + 999);
    if (error) throw new Error(arabicError(error));
    out.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  return out;
}

function SettingsPage() {
  const sq = useQuery(settingsQuery());
  const user = useQuery({ queryKey: ["me"], queryFn: async () => (await supabase.auth.getUser()).data.user });
  const platformOwner = useQuery({
    queryKey: ["platform-owner"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("is_owner");
      if (error) throw new Error(arabicError(error));
      return !!data;
    },
    staleTime: 5 * 60_000,
  });
  const applications = useQuery({
    queryKey: ["tenant-applications"],
    enabled: platformOwner.data === true,
    queryFn: async () => {
      const { data, error } = await supabase.from("tenant_applications").select("*").order("created_at", { ascending: false });
      if (error) throw new Error(arabicError(error));
      return data;
    },
  });
  const qc = useQueryClient();
  const { run, busy } = useRun();
  const [f, setF] = useState({
    business_name: "",
    business_phone: "",
    payment_numbers: "",
    payment_template: "",
    booking_template: "",
    paid_template: "",
    invoice_footer: "",
    auto_generate_invoices: true,
    whatsapp_direct: true,
    whatsapp_auto_booking: false,
    whatsapp_auto_paid: false,
    whatsapp_test_number: "",
  });
  const [pending, setPending] = useState<{ name: string; payload: Payload } | null>(null);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<Record<string, Record<string, number>> | null>(null);
  const [exporting, setExporting] = useState(false);
  const [pw, setPw] = useState({ current: "", next: "" });
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (sq.data)
      setF({
        business_name: sq.data.business_name,
        business_phone: sq.data.business_phone,
        payment_numbers: sq.data.payment_numbers,
        payment_template: sq.data.payment_template,
        booking_template: sq.data.booking_template,
        paid_template: sq.data.paid_template,
        invoice_footer: sq.data.invoice_footer,
        auto_generate_invoices: sq.data.auto_generate_invoices,
        whatsapp_direct: sq.data.whatsapp_direct,
        whatsapp_auto_booking: sq.data.whatsapp_auto_booking,
        whatsapp_auto_paid: sq.data.whatsapp_auto_paid,
        whatsapp_test_number: sq.data.whatsapp_test_number,
      });
  }, [sq.data]);

  if (sq.isLoading) return <Loading />;

  async function onFile(file: File) {
    try {
      const text = await file.text();
      let payload: Payload;
      if (file.name.toLowerCase().endsWith(".csv")) {
        const rows = parseCSV(text);
        if (!rows.length || !("price" in rows[0]!)) throw new Error("ملف CSV غير معروف — المدعوم حاليًا ملف الباقات (name, price, size_gb, type)");
        payload = { packages: rows };
      } else {
        const j = JSON.parse(text);
        payload = {
          packages: j.packages ?? [],
          family_lines: j.family_lines ?? j.family_groups ?? [],
          customers: j.customers ?? [],
          subscriptions: j.subscriptions ?? [],
          invoices: j.invoices ?? [],
        };
        if (!Object.values(payload).some((a) => a.length)) throw new Error("الملف لا يحتوي على بيانات قابلة للاستيراد");
      }
      setResult(null);
      setPending({ name: file.name, payload });
    } catch (e) {
      toast.error(e instanceof SyntaxError ? "الملف ليس JSON صحيحًا" : arabicError(e));
    }
  }

  async function doImport() {
    if (!pending) return;
    setImporting(true);
    try {
      const r = await importBackup(pending.payload);
      setResult(r);
      setPending(null);
      toast.success("تم الاستيراد بنجاح");
      await refreshData(qc);
    } catch (e) {
      toast.error(arabicError(e));
    } finally {
      setImporting(false);
    }
  }

  async function doExport() {
    setExporting(true);
    try {
      const [customers, subscriptions, invoices, packages, family_groups] = await Promise.all([
        fetchTable("customers"),
        fetchTable("subscriptions"),
        fetchTable("invoices"),
        fetchTable("packages"),
        fetchTable("family_groups"),
      ]);
      const data = {
        meta: { app: "Net Lite", format_version: 1, created_at: new Date().toISOString(), counts: { customers: customers.length, subscriptions: subscriptions.length, invoices: invoices.length, packages: packages.length, family_groups: family_groups.length } },
        packages,
        family_groups,
        customers,
        subscriptions,
        invoices,
      };
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `net-lite-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      toast.success("تم تنزيل النسخة الاحتياطية");
    } catch (e) {
      toast.error(arabicError(e));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader title="الإعدادات" />

      <Section icon={User} title="الحساب الحالي">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span dir="ltr">{user.data?.email}</span>
          <Pill tone="success">{platformOwner.data ? "مالك المنصة" : "مدير النشاط"}</Pill>
        </div>
        <form
          className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            if (pw.next.length < 8) return void toast.error("كلمة المرور الجديدة يجب ألا تقل عن 8 أحرف");
            const { error } = await supabase.auth.updateUser({ password: pw.next, current_password: pw.current } as { password: string });
            if (error) return void toast.error(/current|invalid/i.test(error.message) ? "كلمة المرور الحالية غير صحيحة" : "تعذر تغيير كلمة المرور");
            setPw({ current: "", next: "" });
            toast.success("تم تغيير كلمة المرور");
          }}
        >
          <Field label="كلمة المرور الحالية">
            <Input type="password" dir="ltr" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
          </Field>
          <Field label="كلمة المرور الجديدة">
            <Input type="password" dir="ltr" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
          </Field>
          <Button type="submit" variant="outline">
            <KeyRound /> تغيير
          </Button>
        </form>
      </Section>

      <PushNotificationsSection />

      <Section icon={Building2} title="بيانات النشاط والفواتير">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="اسم النشاط">
            <Input value={f.business_name} onChange={(e) => setF({ ...f, business_name: e.target.value })} />
          </Field>
          <Field label="رقم التواصل">
            <Input dir="ltr" className="text-start" value={f.business_phone} onChange={(e) => setF({ ...f, business_phone: e.target.value })} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="أرقام / طرق الدفع" hint="تظهر في رسائل طلب الدفع وعلى الفاتورة. مثال: فودافون كاش 010xxxxxxxx">
              <Input value={f.payment_numbers} onChange={(e) => setF({ ...f, payment_numbers: e.target.value })} />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="تذييل الفاتورة">
              <Input value={f.invoice_footer} onChange={(e) => setF({ ...f, invoice_footer: e.target.value })} />
            </Field>
          </div>
          <label className="flex items-center justify-between gap-3 rounded-xl border p-3 sm:col-span-2">
            <span className="text-sm">
              إصدار الفواتير تلقائيًا يوم 12 ويوم 28
              <span className="block text-xs text-muted-foreground">يوم 12 لفواتير تجديد 15، ويوم 28 لفواتير تجديد 1 من الشهر التالي. تصدر تلقائيًا حتى مع إغلاق التطبيق بقيمة باقة العميل، بدون تكرار، وتشمل المحجوزين.</span>
            </span>
            <Switch checked={f.auto_generate_invoices} onCheckedChange={(v) => setF({ ...f, auto_generate_invoices: v })} />
          </label>
        </div>
      </Section>

      <WhatsAppSection f={f} setF={setF} />
      <InstallSection />

      <Section icon={MessageSquare} title="نصوص رسائل واتساب">
        <p className="text-xs text-muted-foreground">
          المتغيرات المتاحة: {"{الاسم}"} {"{المبلغ}"} {"{الباقة}"} {"{الدورة}"} {"{أرقام_الدفع}"} {"{عدد_الفواتير}"}، وفي رسالة الحجز: {"{رقم_الواتساب}"} {"{رقم_الاشتراك}"} {"{موعد_التفعيل}"} {"{موعد_الفاتورة}"}، وفي فاتورة الدفع: {"{رقم_العائلة}"} {"{تاريخ_الدفع}"}.
        </p>
        <Field label="نص طلب الدفع السابق (محفوظ)">
          <Textarea rows={5} value={f.payment_template} readOnly />
          <span className="block text-xs text-muted-foreground">فواتير التجديد تستخدم التنسيق المعتمد وموعد السداد وبيانات كل عميل؛ النص السابق محفوظ دون تغيير.</span>
        </Field>
        <Field label="رسالة تأكيد الحجز (التنسيق المعتمد)">
          <Textarea rows={18} value={DEFAULT_BOOKING_TEMPLATE} readOnly />
          <span className="block text-xs text-muted-foreground">تُملأ تلقائيًا ببيانات الحجز المحفوظة ومجموعة التجديد؛ النص السابق محفوظ دون تغيير.</span>
        </Field>
        <Field label="رسالة تأكيد استلام المبلغ">
          <Textarea rows={12} value={f.paid_template} onChange={(e) => setF({ ...f, paid_template: e.target.value })} />
        </Field>
      </Section>

      <Button size="lg" className="w-full" disabled={busy} onClick={() => run(() => saveSettings(f), "تم حفظ الإعدادات", ["settings"])}>
        {busy && <Loader2 className="animate-spin" />} حفظ الإعدادات
      </Button>

      <Section icon={FileJson} title="النسخ الاحتياطي">
        {platformOwner.data && (
          <>
            <p className="text-sm text-muted-foreground">
              استيراد البيانات القديمة متاح لمالك المنصة فقط، حتى لا تنتقل بيانات بين أنشطة التجار.
            </p>
            <input
              ref={fileRef}
              type="file"
              accept=".json,.csv,application/json,text/csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void onFile(file);
              }}
            />
            <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={importing}>
              {importing ? <Loader2 className="animate-spin" /> : <Upload />} اختيار ملف للاستيراد
            </Button>
          </>
        )}
        <Button variant="outline" onClick={doExport} disabled={exporting}>
          {exporting ? <Loader2 className="animate-spin" /> : <Download />} تنزيل نسخة احتياطية لهذا النشاط
        </Button>
        {platformOwner.data && result && (
          <div className="rounded-xl bg-success-soft p-3 text-sm">
            <p className="mb-1 font-semibold text-success">نتيجة الاستيراد</p>
            <ul className="space-y-0.5">
              {Object.entries(result).map(([k, v]) => (
                <li key={k}>
                  {LABELS[k] ?? k}: أُضيف {v["added"] ?? 0}، موجود مسبقًا {v["skipped"] ?? 0}
                  {v["merged_vip_lines"] ? `، ودُمج ${v["merged_vip_lines"]} خط VIP تحت عملائهم` : ""}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Section>

      {platformOwner.data && <Section icon={ShieldCheck} title="طلبات انضمام التجار">
        <p className="text-sm text-muted-foreground">
          الطلبات الجديدة تظهر هنا. عند الضغط على «قبول وإرسال دعوة» ينشئ النظام مساحة مستقلة للنشاط ويرسل رابط تفعيل آمن إلى بريد التاجر.
        </p>
        {applications.isLoading ? (
          <Loading />
        ) : applications.error ? (
          <p className="text-sm text-destructive">تعذر تحميل طلبات الانضمام.</p>
        ) : (applications.data ?? []).length === 0 ? (
          <p className="rounded-xl border p-4 text-center text-sm text-muted-foreground">لا توجد طلبات انضمام حتى الآن.</p>
        ) : (
          <div className="space-y-3">
            {applications.data!.map((a) => (
              <div key={a.id} className="space-y-3 rounded-xl border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold">{a.business_name}</div>
                  <Pill tone={a.status === "approved" ? "success" : a.status === "rejected" ? "destructive" : "info"}>
                    {a.status === "approved" ? "تم إرسال الدعوة" : a.status === "rejected" ? "مرفوض" : a.status === "inviting" ? "جار تجهيز الدعوة" : "قيد المراجعة"}
                  </Pill>
                </div>
                <div className="space-y-1 text-sm">
                  <p>مقدم الطلب: {a.contact_name}</p>
                  <p dir="ltr" className="text-start">{a.email}</p>
                  {a.phone && <p dir="ltr" className="text-start">{a.phone}</p>}
                  {a.notes && <p className="rounded-lg bg-muted p-2">{a.notes}</p>}
                  <p className="text-xs text-muted-foreground">تاريخ الطلب: {new Date(a.created_at).toLocaleString("ar-EG")}</p>
                </div>
                {a.status === "pending" && (
                  <div className="grid grid-cols-2 gap-2">
                    <Button size="sm" onClick={() => run(
                      async () => {
                        const { data, error } = await supabase.functions.invoke("approve-tenant-application", { body: { applicationId: a.id } });
                        if (error) throw error;
                        if (data?.error) throw new Error(data.error);
                        return data;
                      },
                      "تم قبول التاجر وإرسال رابط التفعيل إلى بريده",
                      ["tenant-applications"],
                    )}>
                      <UserCheck /> قبول وإرسال دعوة
                    </Button>
                    <Button size="sm" variant="outline" className="text-destructive" onClick={() => run(
                      () => supabase.from("tenant_applications").update({ status: "rejected", reviewed_at: new Date().toISOString(), reviewed_by: user.data?.id ?? null }).eq("id", a.id),
                      "تم رفض الطلب",
                      ["tenant-applications"],
                    )}>
                      <UserX /> رفض
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Section>}

      <ConfirmDialog
        open={!!pending}
        onOpenChange={(v) => !v && setPending(null)}
        title={`استيراد ${pending?.name ?? ""}؟`}
        description={
          pending
            ? `سيتم استيراد: ${Object.entries(pending.payload)
                .filter(([, v]) => v.length)
                .map(([k, v]) => `${v.length} ${LABELS[k === "family_lines" ? "groups" : k] ?? k}`)
                .join("، ")}. البيانات الموجودة لن تتكرر.`
            : ""
        }
        confirmLabel="استيراد"
        onConfirm={doImport}
      />
    </div>
  );
}

type WaForm = { whatsapp_direct: boolean; whatsapp_auto_booking: boolean; whatsapp_auto_paid: boolean; whatsapp_test_number: string };

const KIND_LABEL: Record<string, string> = { payment_request: "طلب دفع", booking: "حجز", paid: "تأكيد دفع", test: "اختبار", custom: "رسالة" };

function WhatsAppSection<T extends WaForm>({ f, setF }: { f: T; setF: (v: T) => void }) {
  const getStatus = useServerFn(whatsappStatus);
  const status = useQuery({ queryKey: ["wa-status"], queryFn: () => getStatus(), staleTime: 60_000, retry: false });
  const log = useQuery({
    queryKey: ["wa-log"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("whatsapp_messages")
        .select("id,created_at,to_number,kind,status,error")
        .order("created_at", { ascending: false })
        .limit(8);
      if (error) throw new Error(arabicError(error));
      return data;
    },
  });
  const { data: settings } = useQuery(settingsQuery());
  const wa = useWhatsApp();
  const st = status.data;
  const toggle = (k: keyof WaForm, label: string, hint: string) => (
    <label className="flex items-center justify-between gap-3 rounded-xl border p-3">
      <span className="text-sm">
        {label}
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      <Switch checked={f[k] as boolean} onCheckedChange={(v) => setF({ ...f, [k]: v })} />
    </label>
  );

  return (
    <Section icon={MessageCircle} title="ربط واتساب (Omdaa)">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/60 p-3 text-sm">
        {status.isLoading ? (
          <span className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> جارٍ فحص الاتصال...
          </span>
        ) : st?.connected ? (
          <span className="flex items-center gap-2 font-semibold text-success">
            <CheckCircle2 className="size-4" /> متصل {st.name ? `· ${st.name}` : ""} {st.phone && <span dir="ltr">+{st.phone}</span>}
          </span>
        ) : (
          <span className="flex items-center gap-2 font-semibold text-destructive">
            <XCircle className="size-4" /> {st?.error || "غير متصل"}
          </span>
        )}
        <Button size="sm" variant="outline" onClick={() => status.refetch()} disabled={status.isFetching}>
          <RefreshCw className={status.isFetching ? "animate-spin" : ""} /> اختبار الاتصال
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        مفتاح Omdaa ورقم الجلسة محفوظان بشكل آمن في إعدادات الخادم ولا يظهران داخل التطبيق.
        {st && (!st.hasKey || !st.hasSession) && " (أحدهما غير مضبوط)"}
      </p>
      {toggle("whatsapp_direct", "إرسال الرسائل مباشرة من التطبيق", "زر «إرسال طلب دفع» و«رسالة الحجز» يرسلان فورًا عبر Omdaa بدل فتح واتساب.")}
      {toggle("whatsapp_auto_booking", "إرسال رسالة الحجز تلقائيًا", "عند تسجيل حجز جديد تُرسل رسالة الحجز للعميل مباشرة.")}
      {toggle("whatsapp_auto_paid", "إرسال تأكيد استلام المبلغ تلقائيًا", "يكون مفعّلًا افتراضيًا في نافذة تأكيد الدفع، ويمكن إلغاؤه لكل فاتورة.")}
      <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
        <Field label="رقم لاستقبال رسائل الاختبار">
          <Input inputMode="tel" dir="ltr" className="text-start" placeholder="01xxxxxxxxx" value={f.whatsapp_test_number} onChange={(e) => setF({ ...f, whatsapp_test_number: e.target.value })} />
        </Field>
        <Button
          variant="outline"
          disabled={wa.sending}
          onClick={() => {
            if (!f.whatsapp_test_number.trim()) return void toast.error("اكتب رقم الاختبار أولًا");
            void wa.sendMessage(
              { phone: f.whatsapp_test_number, text: "رسالة اختبار من تطبيق Net Lite – نت لايت ✅", kind: "test" },
              { forceDirect: true },
            ).then(() => log.refetch());
          }}
        >
          {wa.sending ? <Loader2 className="animate-spin" /> : <Send />} إرسال رسالة اختبار
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground">
        <span>آخر محاولة: {settings?.whatsapp_last_attempt_at ? formatDateTime(settings.whatsapp_last_attempt_at) : "—"}</span>
        <span>آخر نجاح: {settings?.whatsapp_last_success_at ? formatDateTime(settings.whatsapp_last_success_at) : "—"}</span>
      </div>
      {!!log.data?.length && (
        <div className="space-y-1.5">
          <p className="text-sm font-semibold">آخر الرسائل المرسلة</p>
          {log.data.map((m) => (
            <div key={m.id} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs">
              <span className="min-w-0 truncate">
                {KIND_LABEL[m.kind] ?? m.kind} · <span dir="ltr">{m.to_number}</span>
                {m.error && !["BOOKING_SENDING", "BOOKING_DUPLICATE"].includes(m.error) && <span className="block truncate text-destructive">{m.error}</span>}
              </span>
              <span className="shrink-0 text-end">
                {m.status === "sent" ? <Pill tone="success">أُرسلت</Pill> : m.status === "duplicate" || m.error === "BOOKING_DUPLICATE" ? <Pill>لم تتكرر</Pill> : m.status === "sending" || m.error === "BOOKING_SENDING" ? <Pill tone="info">قيد الإرسال</Pill> : <Pill tone="destructive">فشلت</Pill>}
                <span className="mt-0.5 block text-muted-foreground">{formatDateTime(m.created_at)}</span>
              </span>
            </div>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">اضغط «حفظ الإعدادات» بالأسفل بعد تغيير أي اختيار.</p>
    </Section>
  );
}


function decodeApplicationServerKey(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function PushNotificationsSection() {
  const getPublicKey = useServerFn(getPushPublicKey);
  const getDeviceState = useServerFn(getPushSubscriptionState);
  const saveSubscription = useServerFn(savePushSubscription);
  const setSubscriptionEnabled = useServerFn(setPushSubscriptionEnabled);
  const qc = useQueryClient();
  const [endpoint, setEndpoint] = useState("");
  const [supported, setSupported] = useState(true);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");
  const [busy, setBusy] = useState(false);
  const publicKey = useQuery({
    queryKey: ["push-public-key"],
    queryFn: () => getPublicKey(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const device = useQuery({
    queryKey: ["push-device-state", endpoint],
    queryFn: () => getDeviceState({ data: { endpoint } }),
    enabled: !!endpoint,
    retry: false,
  });

  useEffect(() => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      setSupported(false);
      setPermission("unsupported");
      return;
    }
    setPermission(Notification.permission);
    let active = true;
    void navigator.serviceWorker.register("/sw.js", { scope: "/" })
      .then((registration) => registration.pushManager.getSubscription())
      .then((subscription) => {
        if (active) setEndpoint(subscription?.endpoint ?? "");
      })
      .catch(() => {
        if (active) setSupported(false);
      });
    return () => { active = false; };
  }, []);

  const enabled = device.data?.enabled === true;
  const registered = device.data?.registered === true;
  const iosNeedsInstall = typeof navigator !== "undefined"
    && /iphone|ipad|ipod/i.test(navigator.userAgent)
    && !window.matchMedia("(display-mode: standalone)").matches
    && !(navigator as Navigator & { standalone?: boolean }).standalone;

  async function togglePush() {
    if (busy) return;
    setBusy(true);
    try {
      if (!supported) throw new Error("المتصفح الحالي لا يدعم إشعارات الويب");
      if (iosNeedsInstall) throw new Error("على الآيفون ثبّت التطبيق على الشاشة الرئيسية أولًا، ثم افتحه منها");
      if (permission === "denied") throw new Error("إذن الإشعارات مرفوض من إعدادات المتصفح؛ غيّره إلى سماح");
      if (endpoint && registered) {
        await setSubscriptionEnabled({ data: { endpoint, enabled: !enabled } });
        await qc.invalidateQueries({ queryKey: ["push-device-state", endpoint] });
        toast.success(enabled ? "تم إيقاف الإشعارات على هذا الجهاز" : "تم تشغيل الإشعارات على هذا الجهاز");
        return;
      }

      let currentPermission = Notification.permission;
      if (currentPermission === "default") {
        currentPermission = await Notification.requestPermission();
        setPermission(currentPermission);
      }
      if (currentPermission !== "granted") throw new Error("لم يتم السماح بإرسال الإشعارات");
      if (!publicKey.data) throw new Error("مفتاح الإشعارات العام غير مضبوط على الخادم حتى الآن");

      const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription()
        ?? await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeApplicationServerKey(publicKey.data) as BufferSource,
        });
      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) {
        throw new Error("تعذر قراءة بيانات اشتراك هذا الجهاز");
      }
      await saveSubscription({
        data: {
          endpoint: json.endpoint,
          expirationTime: subscription.expirationTime,
          keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
          userAgent: navigator.userAgent,
        },
      });
      setEndpoint(json.endpoint);
      await qc.invalidateQueries({ queryKey: ["push-device-state", json.endpoint] });
      toast.success("تم تفعيل إشعارات الموبايل على هذا الجهاز");
    } catch (error) {
      toast.error(arabicError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section icon={Bell} title="إشعارات الموبايل">
      <p className="text-sm text-muted-foreground">
        استقبل تنبيهات Net Lite حتى بعد إغلاق الموقع أو تسجيل الخروج، طالما الجهاز متصل بالإنترنت وإذن الإشعارات مسموح.
      </p>
      {!supported ? (
        <p className="rounded-lg bg-muted p-3 text-sm">المتصفح الحالي لا يدعم إشعارات الويب. جرّب Chrome على أندرويد أو ثبّت التطبيق على الشاشة الرئيسية في الآيفون.</p>
      ) : iosNeedsInstall ? (
        <p className="rounded-lg bg-muted p-3 text-sm">على الآيفون: افتح الموقع من Safari، اختر «إضافة إلى الشاشة الرئيسية»، ثم افتح التطبيق المثبّت لتفعيل الإشعارات.</p>
      ) : permission === "denied" ? (
        <p className="rounded-lg bg-muted p-3 text-sm">إذن الإشعارات مرفوض من المتصفح. افتح إعدادات الموقع في المتصفح وغيّر الإشعارات إلى «سماح».</p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
          <div>
            <p className="font-semibold">{enabled ? "الإشعارات مفعّلة على هذا الجهاز" : registered ? "الإشعارات متوقفة على هذا الجهاز" : "الإشعارات غير مفعّلة"}</p>
            <p className="text-xs text-muted-foreground">
              {publicKey.isLoading ? "جارٍ تجهيز إعدادات الإشعارات..." : publicKey.data ? "يمكنك تشغيلها أو إيقافها من هنا." : "الإعدادات العامة للإشعارات لم تكتمل على الخادم بعد."}
            </p>
          </div>
          <Button onClick={() => void togglePush()} disabled={busy || publicKey.isLoading || (!publicKey.data && !registered)}>
            {busy ? <Loader2 className="animate-spin" /> : <Bell />}
            {enabled ? "إيقاف على هذا الجهاز" : registered ? "تشغيل الإشعارات" : "تفعيل الإشعارات"}
          </Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">إيقاف الإشعارات من هنا لا يحذف بيانات الجهاز. وتسجيل الخروج وحده لا يوقفها.</p>
    </Section>
  );
}

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

function InstallSection() {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(false);
  const [ios, setIos] = useState(false);
  useEffect(() => {
    setInstalled(window.matchMedia("(display-mode: standalone)").matches);
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent));
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPrompt(e as InstallPrompt);
    };
    const onInstalled = () => setInstalled(true);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);
  return (
    <Section icon={Smartphone} title="تثبيت التطبيق على الموبايل">
      {installed ? (
        <p className="text-sm text-success">التطبيق مثبّت على هذا الجهاز ✅</p>
      ) : prompt ? (
        <Button
          className="w-full"
          onClick={async () => {
            await prompt.prompt();
            const r = await prompt.userChoice;
            if (r.outcome === "accepted") setInstalled(true);
            setPrompt(null);
          }}
        >
          <Smartphone /> تثبيت Net Lite على الشاشة الرئيسية
        </Button>
      ) : ios ? (
        <p className="text-sm text-muted-foreground">على الآيفون: افتح الموقع من Safari، اضغط زر المشاركة ثم «إضافة إلى الشاشة الرئيسية».</p>
      ) : (
        <p className="text-sm text-muted-foreground">
          على أندرويد: افتح الموقع المنشور من Chrome، ثم من القائمة (⋮) اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».
        </p>
      )}
    </Section>
  );
}
