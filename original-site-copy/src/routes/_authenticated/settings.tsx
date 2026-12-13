import { useEffect, useRef, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Upload, User, MessageSquare, Building2, Loader2, KeyRound, FileText, MessageCircle, CheckCircle2, XCircle, RefreshCw, Send, Smartphone, LogOut, Trash2, AlertTriangle, Bell, ShieldCheck } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { whatsappStatus, whatsappConnect, whatsappDisconnect, whatsappWebhookDiagnostics, resetWhatsappWebhookCircuitBreaker, whatsappAiAutoReplyStatus, setWhatsappAiAutoReply, getOmdaaTestAccountDiagnostics } from "@/lib/whatsapp.functions";
import { getPushPublicKey, getPushSubscriptionState, savePushSubscription, setPushSubscriptionEnabled, getNotificationPreferences, setNotificationPreference, sendPushTestNotification } from "@/lib/push.functions";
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
import { importBackup, importMerchantBackup, saveSettings } from "@/lib/actions";
import { parseCSV } from "@/lib/csv";
import { DEFAULT_BOOKING_TEMPLATE, DEFAULT_PAID_TEMPLATE, DEFAULT_PAYMENT_TEMPLATE } from "@/lib/messages";
import { MerchantLegalSection } from "@/components/app/merchant-legal-section";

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

type Payload = Record<string, any>;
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
  const navigate = useNavigate();
  const [activeSection, setActiveSection] = useState<"account" | "password" | "business" | "whatsapp" | "templates" | "install" | "backup" | "notifications" | "legal" | null>(null);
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
  // Never load merchant workspace settings for the platform owner.
  const sq = useQuery({ ...settingsQuery(), enabled: platformOwner.data === false });
  const tenantMembership = useQuery({
    queryKey: ["account-tenant-membership", user.data?.id],
    enabled: !!user.data?.id && platformOwner.data === false,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("tenant_memberships")
        .select("role, status")
        .eq("user_id", user.data!.id)
        .maybeSingle();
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
  const [pdfExporting, setPdfExporting] = useState(false);
  const [pw, setPw] = useState({ current: "", next: "" });
  const [resetBusy, setResetBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteProgressMessage, setDeleteProgressMessage] = useState("");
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

  if (sq.isLoading || platformOwner.isLoading) return <Loading />;
  if (platformOwner.isError) return <div className="p-6 text-center text-sm text-destructive">تعذر التحقق من صلاحيات الحساب. حدّث الصفحة أو سجّل الدخول مرة أخرى.</div>;

  async function onFile(file: File) {
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error("حجم الملف أكبر من الحد المسموح (8 ميجابايت)");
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
          settings: j.settings ?? null,
        };
        for (const key of ["packages", "family_lines", "customers", "subscriptions", "invoices"]) {
          if (!Array.isArray(payload[key])) throw new Error("تنسيق بيانات النسخة الاحتياطية غير صالح");
        }
        if (payload.settings !== null && (typeof payload.settings !== "object" || Array.isArray(payload.settings))) throw new Error("إعدادات النسخة الاحتياطية غير صالحة");
        if (!Object.values(payload).some((value) => Array.isArray(value) && value.length > 0)) throw new Error("الملف لا يحتوي على بيانات قابلة للاستيراد");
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
      const r = platformOwner.data ? await importBackup(pending.payload) : await importMerchantBackup(pending.payload);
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
        fetchTable("customers"), fetchTable("subscriptions"), fetchTable("invoices"),
        fetchTable("packages"), fetchTable("family_groups"),
      ]);
      const backup = {
        format: "net-lite-backup",
        schema_version: 1,
        exported_at: new Date().toISOString(),
        business_name: sq.data?.business_name || "نشاطي",
        tenant_id: sq.data?.tenant_id,
        settings: sq.data ?? null,
        packages, family_lines: family_groups, customers, subscriptions, invoices,
      };
      const json = JSON.stringify(backup, null, 2);
      if (new TextEncoder().encode(json).byteLength > 8 * 1024 * 1024) throw new Error("حجم بيانات النشاط تجاوز الحد الحالي (8 ميجابايت). يلزم دعم النسخ المجزأة لهذا الحجم.");
      const blob = new Blob([json], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "net-lite-backup-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
      document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
      toast.success("تم تنزيل النسخة الاحتياطية بصيغة JSON");
    } catch (e) { toast.error(arabicError(e)); }
    finally { setExporting(false); }
  }
  async function doExportPdf() {
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      toast.error("اسمح بفتح النوافذ المنبثقة لتنزيل نسخة PDF");
      return;
    }
    setPdfExporting(true);
    try {
      const [customers, subscriptions, invoices, packages, family_groups] = await Promise.all([
        fetchTable("customers"), fetchTable("subscriptions"), fetchTable("invoices"),
        fetchTable("packages"), fetchTable("family_groups"),
      ]);
      const customerNames = new Map(customers.map((row: any) => [row.id, row.name]));
      const escapeHtml = (value: unknown) => String(value ?? "—").replace(/[&<>"']/g, (ch) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
      })[ch]!);
      const format = (value: unknown, key: string) => {
        if (value === null || value === undefined || value === "") return "—";
        if (typeof value === "boolean") return value ? "نعم" : "لا";
        if (key.endsWith("_at") || key.endsWith("_date") || ["due_date","billing_period"].includes(key)) {
          return escapeHtml(new Date(String(value)).toLocaleDateString("ar-EG"));
        }
        return escapeHtml(value);
      };
      const renderSection = (title: string, rows: any[], columns: [string,string][]) => `
        <section><h2>${escapeHtml(title)} <small>(${rows.length})</small></h2>
        ${rows.length ? rows.map((row) => `<article><table><tbody>${columns
          .filter(([key]) => row[key] !== null && row[key] !== undefined && row[key] !== "")
          .map(([key,label]) => `<tr><th>${escapeHtml(label)}</th><td>${format(row[key],key)}</td></tr>`).join("")}
        </tbody></table></article>`).join("") : '<p class="empty">لا توجد بيانات في هذا القسم.</p>'}</section>`;
      const customerColumns: [string,string][] = [
        ["name","اسم العميل"],["whatsapp_number","رقم واتساب"],["renewal_number","رقم التجديد"],
        ["status","الحالة"],["is_vip","VIP"],["activated_at","تاريخ التفعيل"],["notes","ملاحظات"],
      ];
      const lineColumns: [string,string][] = [
        ["name","اسم العميل"],["package_name","الباقة"],["package_type","نوع الباقة"],["size_gb","السعة (GB)"],
        ["price","السعر"],["line_number","رقم الخط"],["activation_number","رقم التفعيل"],["imei","IMEI"],
        ["family_number","رقم العائلة"],["activation_date","تاريخ التفعيل"],["renewal_day","يوم التجديد"],["status","الحالة"],["notes","ملاحظات"],
      ];
      const invoiceColumns: [string,string][] = [
        ["invoice_number","رقم الفاتورة"],["customer_name","اسم العميل"],["amount","المبلغ"],
        ["billing_period","فترة الفاتورة"],["invoice_date","تاريخ الفاتورة"],["due_date","تاريخ الاستحقاق"],
        ["status","الحالة"],["paid_at","تاريخ السداد"],["payment_notes","ملاحظات الدفع"],["transfer_from","جهة التحويل"],
      ];
      const packageColumns: [string,string][] = [["name","اسم الباقة"],["type","النوع"],["size_gb","السعة (GB)"],["price","السعر"],["is_active","نشطة"],["notes","ملاحظات"]];
      const groupColumns: [string,string][] = [["group_number","رقم الخط العائلي"],["name","الاسم"],["kind","النوع"],["expiry_date","تاريخ الانتهاء"],["notes","ملاحظات"]];
      const invoiceRows = invoices.map((row: any) => ({...row, customer_name: customerNames.get(row.customer_id) ?? "—"}));
      const lineRows = subscriptions.map((row: any) => ({...row, name: customerNames.get(row.customer_id) ?? "—"}));
      const businessName = sq.data?.business_name || "نشاطي";
      const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>النسخة الاحتياطية - ${escapeHtml(businessName)}</title>
      <style>
      @page{size:A4;margin:14mm}*{box-sizing:border-box}body{font-family:Arial,Tahoma,sans-serif;color:#172033;margin:0;line-height:1.55}
      header{text-align:center;border-bottom:2px solid #334155;padding-bottom:14px;margin-bottom:22px}h1{font-size:23px;margin:0 0 5px}header p{margin:3px;color:#475569;font-size:12px}
      h2{font-size:17px;background:#eef2f7;padding:8px 10px;border-radius:6px;margin:20px 0 10px}h2 small{font-size:12px;color:#475569;font-weight:normal}
      article{border:1px solid #dbe2ea;border-radius:6px;margin:8px 0;padding:5px 9px;break-inside:avoid}table{width:100%;border-collapse:collapse;font-size:11px}
      th,td{text-align:right;padding:4px 7px;border-bottom:1px solid #edf0f4;vertical-align:top}th{width:32%;color:#475569;font-weight:600}tr:last-child th,tr:last-child td{border-bottom:0}
      .empty{color:#64748b;font-size:12px}footer{margin-top:25px;border-top:1px solid #cbd5e1;padding-top:9px;color:#64748b;font-size:10px;text-align:center}
      </style></head><body><header><h1>النسخة الاحتياطية لبيانات النشاط</h1><p>${escapeHtml(businessName)}</p><p>تاريخ إنشاء النسخة: ${escapeHtml(new Date().toLocaleString("ar-EG"))}</p></header>
      ${renderSection("العملاء",customers,customerColumns)}
      ${renderSection("الخطوط والاشتراكات",lineRows,lineColumns)}
      ${renderSection("الفواتير",invoiceRows,invoiceColumns)}
      ${renderSection("الباقات والأسعار",packages,packageColumns)}
      ${renderSection("خطوط العائلة",family_groups,groupColumns)}
      <footer>تم إنشاء هذا التقرير من حساب النشاط في Net Lite. احتفظ بالملف في مكان آمن لاحتوائه على بيانات العملاء.</footer>
      <script>window.onload=()=>setTimeout(()=>window.print(),400);</script></body></html>`;
      printWindow.document.open();
      printWindow.document.write(html);
      printWindow.document.close();
      toast.success("تم تجهيز النسخة. اختر «حفظ كملف PDF» من نافذة الطباعة");
    } catch (e) {
      printWindow.close();
      toast.error(arabicError(e));
    } finally {
      setPdfExporting(false);
    }
  }

  async function sendPasswordReset() {
    const email = user.data?.email;
    if (!email) return void toast.error("تعذر تحديد البريد الإلكتروني للحساب");
    setResetBusy(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password?flow=recovery`,
      });
      if (error) throw error;
      toast.success("لو البريد مسجل، هتوصلك رسالة فيها رابط إعادة تعيين كلمة المرور");
    } catch (error) {
      toast.error(arabicError(error));
    } finally {
      setResetBusy(false);
    }
  }

  async function deleteMerchantAccount() {
    setDeleteBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke("delete-tenant-account", {
        body: { confirmation: "DELETE" },
      });
      if (error) throw error;
      if (data?.pending) {
        const message = typeof data.message === "string"
          ? data.message
          : "عملية الحذف لم تكتمل بعد. يمكنك متابعة الحذف بأمان.";
        setDeleteProgressMessage(message);
        toast.info(message);
        await qc.invalidateQueries({ queryKey: ["current-user-tenant-deletion-status"] });
        return;
      }
      if (data?.error) throw new Error(data.error);
      if (data?.success !== true) throw new Error("لم يؤكد الخادم اكتمال حذف الحساب.");
      setDeleteConfirmOpen(false);
      await supabase.auth.signOut({ scope: "local" });
      await qc.cancelQueries();
      qc.clear();
      toast.success("تم حذف الحساب وبيانات النشاط نهائيًا");
      navigate({ to: "/auth", replace: true });
    } catch (error) {
      const message = arabicError(error);
      setDeleteProgressMessage("تعذر إكمال الحذف في هذه المحاولة. إذا بدأت العملية بالفعل، يمكنك الضغط على متابعة الحذف لاستكمال الخطوات المتبقية.");
      toast.error(message);
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader title="الإعدادات" />
      {activeSection === null ? (
        <div className="flex flex-col gap-1.5">
          <button type="button" onClick={() => setActiveSection("account")} className="flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><User className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">الحساب والأمان</b><small className="block truncate text-xs leading-4 text-muted-foreground">البريد الإلكتروني وكلمة المرور وتسجيل الخروج</small></span></button>
          {!platformOwner.data && <button type="button" onClick={() => setActiveSection("business")} className="flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><Building2 className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">بيانات النشاط والفواتير</b><small className="block truncate text-xs leading-4 text-muted-foreground">بيانات النشاط وطرق الدفع وإعدادات الفواتير</small></span></button>}
          {!platformOwner.data && <button type="button" onClick={() => setActiveSection("whatsapp")} className="flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><MessageCircle className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">إعدادات واتساب</b><small className="block truncate text-xs leading-4 text-muted-foreground">الاتصال والإرسال التلقائي والاختبار وسجل الرسائل</small></span></button>}
          {!platformOwner.data && <button type="button" onClick={() => setActiveSection("templates")} className="flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><MessageSquare className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">قوالب الرسائل</b><small className="block truncate text-xs leading-4 text-muted-foreground">رسائل الدفع والحجز وتأكيد استلام المبلغ</small></span></button>}
          <button type="button" onClick={() => setActiveSection("install")} className="flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><Smartphone className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">تثبيت التطبيق</b><small className="block truncate text-xs leading-4 text-muted-foreground">تثبيت Net Lite على الهاتف</small></span></button>
          <button type="button" onClick={() => setActiveSection("notifications")} className="flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><Bell className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">إشعارات الموبايل</b><small className="block truncate text-xs leading-4 text-muted-foreground">تفعيل الإشعارات والتحكم في أنواعها وسجل آخر 5 إشعارات</small></span></button>
          <button type="button" onClick={() => setActiveSection("backup")} className="flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><FileText className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">النسخ الاحتياطي</b><small className="block truncate text-xs leading-4 text-muted-foreground">تنزيل واستعادة بيانات نشاطك بصيغة JSON أو استيراد الباقات من CSV</small></span></button>
          {platformOwner.data === false && <button type="button" onClick={() => setActiveSection("legal")} className="flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><ShieldCheck className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">الشروط والخصوصية وحقوق المنصة</b><small className="block truncate text-xs leading-4 text-muted-foreground">حقوق Net Lite وحماية بيانات نشاطك وعملائك وسياسة واتساب</small></span></button>}
        </div>
      ) : <Button type="button" variant="outline" onClick={() => setActiveSection(activeSection === "password" ? "account" : null)}>
        {activeSection === "password" ? "← رجوع إلى الحساب والأمان" : "← رجوع إلى أقسام الإعدادات"}
      </Button>}

      {activeSection === "account" && <Section icon={User} title="الحساب والأمان">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span dir="ltr">{user.data?.email}</span>
          <Pill tone="success">{platformOwner.data ? "مالك المنصة" : "مدير النشاط"}</Pill>
        </div>
        <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => setActiveSection("password")}>
          <KeyRound /> تغيير كلمة المرور
        </Button>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={async () => {
            const { error } = await supabase.auth.signOut({ scope: "local" });
            if (error) { toast.error("تعذر تسجيل الخروج. حاول مرة أخرى."); return; }
            await qc.cancelQueries();
            qc.clear();
            navigate({ to: "/auth", replace: true });
          }}>
            <LogOut /> تسجيل الخروج من هذا الجهاز
          </Button>
        </div>
        {!platformOwner.data && tenantMembership.data?.role === "owner" && tenantMembership.data.status === "active" && (
          <div className="space-y-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4">
            <div className="flex items-center gap-2 font-semibold text-destructive">
              <AlertTriangle className="size-5" /> حذف الحساب نهائيًا
            </div>
            <p className="text-sm text-muted-foreground">
              حذف حسابك سيؤدي إلى حذف النشاط بالكامل، بما في ذلك العملاء والخطوط والفواتير والباقات والمجموعات والاشتراك وسجلات المساعد وبيانات واتساب. لا يمكن التراجع عن هذه العملية.
            </p>
            <Button type="button" variant="destructive" className="w-full sm:w-auto" onClick={() => setDeleteConfirmOpen(true)} disabled={deleteBusy}>
              <Trash2 /> حذف الحساب نهائيًا
            </Button>
          </div>
        )}
      </Section>}

      {activeSection === "notifications" && platformOwner.isSuccess && user.data?.id && <Section icon={Bell} title="إشعارات الموبايل"><PushNotificationsPanel userId={user.data.id} isPlatformOwner={platformOwner.data === true} /></Section>}

      {activeSection === "password" && <Section icon={KeyRound} title="تغيير كلمة المرور">
        <form
          className="grid gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!pw.current) return void toast.error("اكتب كلمة المرور الحالية");
            if (pw.next.length < 8) return void toast.error("كلمة المرور الجديدة يجب ألا تقل عن 8 أحرف");
            const email = user.data?.email;
            if (!email) return void toast.error("تعذر تحديد البريد الإلكتروني للحساب");
            const { error: verifyError } = await supabase.auth.signInWithPassword({ email, password: pw.current });
            if (verifyError) return void toast.error("كلمة المرور الحالية غير صحيحة");
            const { error } = await supabase.auth.updateUser({ password: pw.next });
            if (error) return void toast.error("تعذر تغيير كلمة المرور");
            setPw({ current: "", next: "" });
            toast.success("تم تغيير كلمة المرور");
            setActiveSection("account");
          }}
        >
          <Field label="كلمة المرور الحالية">
            <Input type="password" dir="ltr" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
          </Field>
          <Field label="كلمة المرور الجديدة">
            <Input type="password" dir="ltr" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
          </Field>
          <Button type="submit" className="w-full">
            <KeyRound /> تأكيد تغيير كلمة المرور
          </Button>
        </form>
        <div className="text-center">
          <Button type="button" variant="link" className="h-auto p-0 text-sm" onClick={sendPasswordReset} disabled={resetBusy || !user.data?.email}>
            {resetBusy ? <Loader2 className="animate-spin" /> : null}
            نسيت كلمة المرور؟
          </Button>
          <p className="mt-1 text-xs text-muted-foreground">هنبعت رسالة استعادة على بريد الحساب فيها رابط آمن لتعيين كلمة مرور جديدة.</p>
        </div>
      </Section>}

      {activeSection === "business" && <Section icon={Building2} title="بيانات النشاط والفواتير">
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
      </Section>}

      {activeSection === "whatsapp" && <WhatsAppSection f={f} setF={setF} isDiagnosticAccount={user.data?.id === "230cb8cb-b57b-4c6b-8672-e25396e44b2f"} />}
      {activeSection === "legal" && platformOwner.data === false && <MerchantLegalSection version={import.meta.env.VITE_APP_VERSION || "1.0.0"} />}
      {activeSection === "install" && <InstallSection />}

      {activeSection === "templates" && <Section icon={MessageSquare} title="قوالب الرسائل">
        <p className="text-xs text-muted-foreground">
          بيانات العميل والباقة والسعر والرقم المشترك تُسحب تلقائيًا من الفاتورة والاشتراك، ورقم التحويل يُسحب من إعدادات التاجر نفسه. المتغيرات المستخدمة: {"{الاسم}"} {"{رقم_الاشتراك}"} {"{الباقة}"} {"{المبلغ}"} {"{أرقام_الدفع}"}، وفي رسالة الحجز: {"{رقم_الواتساب}"} {"{رقم_الاشتراك}"} {"{موعد_التفعيل}"} {"{موعد_الفاتورة}"}، وفي فاتورة الدفع: {"{رقم_العائلة}"} {"{تاريخ_الدفع}"}.
        </p>
        <Field label="نص طلب الدفع">
          <Textarea rows={18} value={f.payment_template || DEFAULT_PAYMENT_TEMPLATE} onChange={(e) => setF({ ...f, payment_template: e.target.value })} />
          <span className="block text-xs text-muted-foreground">يتم تخصيص اسم العميل ورقمه المشترك وباقته وسعره من بيانات الفاتورة، بينما رقم التحويل خاص بكل تاجر ويُقرأ من «بيانات النشاط وطرق الدفع».</span>
        </Field>
        <Field label="رسالة تأكيد الحجز">
          <Textarea rows={18} value={f.booking_template || DEFAULT_BOOKING_TEMPLATE} onChange={(e) => setF({ ...f, booking_template: e.target.value })} />
          <span className="block text-xs text-muted-foreground">يمكنك تعديل النص كما تريد، وستُملأ المتغيرات تلقائيًا من بيانات الحجز.</span>
        </Field>
        <Field label="رسالة تأكيد استلام المبلغ">
          <Textarea rows={16} value={f.paid_template || DEFAULT_PAID_TEMPLATE} onChange={(e) => setF({ ...f, paid_template: e.target.value })} />
          <span className="block text-xs text-muted-foreground">يمكنك تعديل النص كما تريد. تُملأ المتغيرات من بيانات العميل والفاتورة، ويُحذف سطر رقم العائلة تلقائيًا إذا لم يكن مسجلًا.</span>
        </Field>
      </Section>}

      {(activeSection === "business" || activeSection === "templates" || activeSection === "whatsapp") && <Button size="lg" className="w-full" disabled={busy} onClick={() => run(() => saveSettings(f), "تم حفظ الإعدادات", ["settings"])}>
        {busy && <Loader2 className="animate-spin" />} حفظ الإعدادات
      </Button>}


      {activeSection === "backup" && <Section icon={FileText} title="النسخ الاحتياطي">
        {!platformOwner.data && (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">نزّل نسخة JSON من بيانات نشاطك: العملاء والخطوط والفواتير والباقات والمجموعات وإعدادات النشاط. يمكن استيرادها لاحقًا إلى نشاطك نفسه. لا تتضمن النسخة ملفات صور إيصالات الفواتير المخزنة.</p>
          <Button variant="outline" onClick={doExport} disabled={exporting}>
            {exporting ? <Loader2 className="animate-spin" /> : <Download />} تنزيل نسخة احتياطية JSON
          </Button>
          <Button variant="outline" onClick={doExportPdf} disabled={pdfExporting}>
            {pdfExporting ? <Loader2 className="animate-spin" /> : <Download />} تنزيل نسخة احتياطية PDF
          </Button>
        </div>
        )}
        <div className="space-y-2 border-t pt-4">
          <p className="text-sm text-muted-foreground">{platformOwner.data ? "استيراد بيانات قديمة إلى مساحة المنصة." : "يمكن استيراد نسخة JSON أو ملف باقات CSV. ستُضاف السجلات الجديدة فقط، وتُتخطى السجلات الموجودة دون حذفها أو استبدالها."}</p>
          <input ref={fileRef} type="file" accept=".json,.csv,application/json,text/csv" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void onFile(file); }} />
          <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={importing}>
            {importing ? <Loader2 className="animate-spin" /> : <Upload />} اختيار ملف للاستيراد
          </Button>
        </div>
        {result && (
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
      </Section>}



      <ConfirmDialog
        open={deleteConfirmOpen}
        onOpenChange={(v) => !deleteBusy && setDeleteConfirmOpen(v)}
        title="تأكيد حذف الحساب نهائيًا"
        description={deleteProgressMessage || "تحذير: سيتم حذف حساب الدخول ومساحة النشاط وجميع بياناتها نهائيًا، بما فيها العملاء والخطوط والفواتير والباقات والمجموعات والاشتراك. لا يمكن استرجاع أي من هذه البيانات بعد الحذف."}
        confirmLabel={deleteBusy ? "جارٍ الحذف..." : deleteProgressMessage ? "متابعة الحذف" : "نعم، احذف حسابي نهائيًا"}
        destructive
        onConfirm={deleteMerchantAccount}
      />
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

function WhatsAppSection<T extends WaForm>({ f, setF, isDiagnosticAccount }: { f: T; setF: (v: T) => void; isDiagnosticAccount: boolean }) {
  const getStatus = useServerFn(whatsappStatus);
  const connectWhatsapp = useServerFn(whatsappConnect);
  const disconnectWhatsapp = useServerFn(whatsappDisconnect);
  const checkWebhook = useServerFn(whatsappWebhookDiagnostics);
  const resetWebhookBreaker = useServerFn(resetWhatsappWebhookCircuitBreaker);
  const queryClient = useQueryClient();
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [webhookReport, setWebhookReport] = useState<Awaited<ReturnType<typeof checkWebhook>> | null>(null);
  const [qrImage, setQrImage] = useState("");
  const [connectionBusy, setConnectionBusy] = useState(false);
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
    <Section icon={MessageCircle} title="ربط واتساب نت لايت">
      {isDiagnosticAccount && <OmdaaTestAccountDiagnostics />}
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
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => status.refetch()} disabled={status.isFetching || connectionBusy}>
            <RefreshCw className={status.isFetching ? "animate-spin" : ""} /> تحديث الحالة
          </Button>
          <Button size="sm" onClick={async () => {
            if (connectionBusy) return;
            setConnectionBusy(true);
            try {
              const result = await connectWhatsapp();
              setQrImage(result.qr);
              if (result.webhookWarning) toast.warning(result.webhookWarning);
              else toast.success("تم تجهيز رمز QR وتسجيل Webhook بنجاح؛ امسحه من واتساب على هاتف التاجر");
              await status.refetch();
            } catch (error) {
              toast.error(arabicError(error));
            } finally {
              setConnectionBusy(false);
            }
          }} disabled={connectionBusy || status.isLoading}>
            {connectionBusy ? <Loader2 className="animate-spin" /> : <Smartphone />} {st?.hasSession ? "عرض / تحديث رمز QR" : "ابدأ ربط واتساب واعرض الرمز"}
          </Button>
          {st?.connected && <Button size="sm" variant="destructive" onClick={async () => {
            if (connectionBusy) return;
            setConnectionBusy(true);
            try {
              await disconnectWhatsapp();
              setQrImage("");
              queryClient.setQueryData(["wa-status"], (current: typeof status.data) => current
                ? { ...current, connected: false, state: "disconnected", phone: "", name: "", error: "تم فصل واتساب" }
                : current);
              toast.success("تم فصل رقم واتساب الخاص بالنشاط");
            } catch (error) {
              toast.error(arabicError(error));
            } finally {
              setConnectionBusy(false);
            }
          }} disabled={connectionBusy}><LogOut /> فصل واتساب</Button>}
          <Button size="sm" variant="outline" disabled={webhookBusy || connectionBusy} onClick={async () => {
            if (webhookBusy) return;
            setWebhookBusy(true);
            try {
              const report = await checkWebhook();
              setWebhookReport(report);
              if (report.testDelivery.ok) toast.success("تم تنفيذ اختبار Webhook لدى Omdaa؛ راجع تفاصيل الفحص بالأسفل");
              else toast.warning("تم الفحص، لكن Omdaa لم تؤكد نجاح اختبار التسليم؛ راجع التفاصيل بالأسفل");
            } catch (error) {
              toast.error(arabicError(error));
            } finally {
              setWebhookBusy(false);
            }
          }}>
            {webhookBusy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            إعادة تسجيل وفحص Webhook
          </Button>
        </div>
      </div>
      {webhookReport && (
        <div className="space-y-2 rounded-xl border p-3 text-sm">
          <p className="font-semibold">نتيجة فحص استقبال رسائل واتساب</p>
          <p>تسجيل Webhook العام: {webhookReport.registration.ok ? "نجح" : "فشل"} — {webhookReport.registration.message}</p>
          <p>نطاق الربط: Webhook واحد على مستوى حساب Omdaa، مشترك بين جميع جلسات التجار.</p>
          <p>توجيه الرسائل: يعتمد على sessionId الموجود في جسم الحدث؛ أي رسالة لا تحتوي sessionId موثوقًا لن تُوجّه إلى أي تاجر.</p>
          <p>إعداد Webhook لدى Omdaa: {webhookReport.providerConfig.ok
            ? webhookReport.providerConfig.configured ? "موجود" : "استجابة ناجحة؛ تفاصيل الإعداد غير متاحة"
            : webhookReport.providerConfig.message}</p>
          <p>العنوان قبل إعادة التسجيل: {webhookReport.previousProviderConfig.ok
            ? webhookReport.previousProviderConfig.urlStatus === "match" ? "كان مطابقًا"
              : webhookReport.previousProviderConfig.urlStatus === "different" ? "كان مختلفًا عن عنوان الموقع"
              : "Omdaa لم تُرجع العنوان السابق"
            : webhookReport.previousProviderConfig.message}</p>
          <p>مطابقة عنوان الاستقبال بعد التسجيل: {webhookReport.providerConfig.ok
            ? webhookReport.providerConfig.urlStatus === "match" ? "العنوان المسجل لدى Omdaa يطابق عنوان الموقع"
              : webhookReport.providerConfig.urlStatus === "different" ? "تحذير: عنوان Webhook المسجل لدى Omdaa مختلف عن عنوان الموقع"
              : "Omdaa لم تُرجع عنوان Webhook في استجابة الفحص؛ لا يمكن تأكيد التطابق"
            : "تعذر التحقق من عنوان الاستقبال"}</p>
          <p>سر التوقيع: {webhookReport.providerConfig.hasSecret === true ? "موجود لدى Omdaa" : webhookReport.providerConfig.hasSecret === false ? "غير موجود لدى Omdaa" : "لم يمكن التحقق"}</p>
          <p>اختبار التسليم: {webhookReport.testDelivery.ok
            ? "استجاب Omdaa لطلب الاختبار بنجاح"
            : webhookReport.testDelivery.message}</p>
          <p>Circuit Breaker: {webhookReport.circuitBreaker.ok
            ? webhookReport.circuitBreaker.circuitOpen ? "مفتوح — Omdaa قد توقف التسليم تلقائيًا" : webhookReport.circuitBreaker.state ?? "الحالة غير محددة"
            : webhookReport.circuitBreaker.message}</p>
          <p>إحصائيات التسليم: {webhookReport.stats.ok
            ? `مرسل ${webhookReport.stats.sent ?? "—"} · ناجح ${webhookReport.stats.delivered ?? "—"} · فاشل ${webhookReport.stats.failed ?? "—"}${webhookReport.stats.lastStatus !== undefined ? ` · آخر HTTP ${webhookReport.stats.lastStatus}` : ""}`
            : webhookReport.stats.message}</p>
          {webhookReport.circuitBreaker.ok && webhookReport.circuitBreaker.circuitOpen && (
            <Button size="sm" variant="destructive" disabled={webhookBusy} onClick={async () => {
              if (webhookBusy) return;
              setWebhookBusy(true);
              try {
                await resetWebhookBreaker();
                const report = await checkWebhook();
                setWebhookReport(report);
                toast.success("تم طلب إعادة ضبط Circuit Breaker وإعادة فحص Webhook");
              } catch (error) {
                toast.error(arabicError(error));
              } finally {
                setWebhookBusy(false);
              }
            }}>
              {webhookBusy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              إعادة ضبط Circuit Breaker
            </Button>
          )}
          {!webhookReport.testDelivery.ok && <p className="text-xs text-muted-foreground">فشل الاختبار لا يثبت وحده أن عنوان الاستقبال خطأ؛ راجع حالة Omdaa ورسالة الاختبار قبل أي تغيير.</p>}
        </div>
      )}
      {!!qrImage && !st?.connected && (
        <div className="flex flex-col items-center gap-3 rounded-xl border p-4 text-center">
          <p className="text-sm font-semibold">رمز QR — امسحه من واتساب على موبايلك</p>
          <img src={qrImage} alt="رمز QR لربط واتساب" className="h-64 w-64 rounded-lg object-contain" />
          <Button size="sm" variant="outline" onClick={async () => {
            setConnectionBusy(true);
            try {
              const result = await connectWhatsapp();
              setQrImage(result.qr);
              if (result.webhookWarning) toast.warning(result.webhookWarning);
            } catch (error) { toast.error(arabicError(error)); }
            finally { setConnectionBusy(false); }
          }} disabled={connectionBusy}><RefreshCw /> تحديث رمز QR</Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        كل تاجر يربط رقم واتساب الخاص بنشاطه من هنا. رمز QR يظهر داخل موقعك فقط، ومفتاح Omdaa محفوظ على الخادم ولا يظهر للتاجر.
        {st && !st.hasKey && " مفتاح Omdaa غير مضبوط على الخادم."}
      </p>
      {!st?.connected && (
        <div className="space-y-3 rounded-xl border border-primary/20 bg-primary/5 p-4">
          <div>
            <p className="font-bold">طريقة ربط واتساب لأول مرة</p>
            <p className="mt-1 text-xs text-muted-foreground">اضغط «ابدأ ربط واتساب واعرض الرمز» بالأعلى، وسيظهر رمز QR هنا. بعد ظهوره اتبع الخطوات التالية من الموبايل الذي عليه رقم واتساب الخاص بالنشاط:</p>
          </div>
          <ol className="space-y-2 text-sm">
            <li className="flex items-start gap-2 rounded-lg bg-background/80 p-3">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">1</span>
              <span><b>افتح واتساب على موبايلك</b><span className="mt-0.5 block text-xs text-muted-foreground">تأكد إنك فاتح الرقم اللي عايز تربطه بالموقع.</span></span>
            </li>
            <li className="flex items-start gap-2 rounded-lg bg-background/80 p-3">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">2</span>
              <span><b>افتح الأجهزة المرتبطة</b><span className="mt-0.5 block text-xs text-muted-foreground">على أندرويد: اضغط ⋮ أعلى الشاشة ثم «الأجهزة المرتبطة». على آيفون: افتح «الإعدادات» داخل واتساب ثم «الأجهزة المرتبطة».</span></span>
            </li>
            <li className="flex items-start gap-2 rounded-lg bg-background/80 p-3">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">3</span>
              <span><b>اضغط «ربط جهاز»</b><span className="mt-0.5 block text-xs text-muted-foreground">قد يطلب منك الموبايل تأكيد هويتك بالبصمة أو رمز القفل.</span></span>
            </li>
            <li className="flex items-start gap-2 rounded-lg bg-background/80 p-3">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">4</span>
              <span><b>امسح رمز QR الظاهر في الموقع</b><span className="mt-0.5 block text-xs text-muted-foreground">وجّه كاميرا واتساب إلى الرمز وانتظر حتى يكتمل الربط وتظهر حالة «متصل».</span></span>
            </li>
          </ol>
          <p className="text-xs text-muted-foreground">لو الرمز انتهت صلاحيته أو لم تتم قراءته، اضغط «تحديث رمز QR» لعرض رمز جديد. خليك فاتح صفحة الإعدادات لحد ما الاتصال يكتمل.</p>
        </div>
      )}
      <WhatsAppAiAutoReplyControl connected={st?.connected === true} />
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


function WhatsAppAiAutoReplyControl({ connected }: { connected: boolean }) {
  const getStatus = useServerFn(whatsappAiAutoReplyStatus);
  const setEnabled = useServerFn(setWhatsappAiAutoReply);
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const status = useQuery({ queryKey: ["wa-ai-auto-reply"], queryFn: () => getStatus(), staleTime: 30_000, retry: false });

  return (
    <div className="space-y-2 rounded-xl border p-3">
      <label className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold">
          الرد التلقائي بالذكاء الاصطناعي
          <span className="block text-xs font-normal text-muted-foreground">
            يرد Gemini على الرسائل النصية الواردة من العملاء عبر رقم النشاط نفسه. لا ينفذ حجوزات أو تعديلات أو عمليات مالية.
          </span>
        </span>
        <Switch
          checked={status.data?.enabled === true}
          disabled={!connected || status.isLoading || busy || !!status.error}
          onCheckedChange={async (enabled) => {
            setBusy(true);
            try {
              await setEnabled({ data: { enabled } });
              await qc.invalidateQueries({ queryKey: ["wa-ai-auto-reply"] });
              toast.success(enabled ? "تم تفعيل الرد التلقائي" : "تم إيقاف الرد التلقائي");
            } catch (error) {
              toast.error(arabicError(error));
            } finally {
              setBusy(false);
            }
          }}
        />
      </label>
      {!connected && <p className="text-xs text-muted-foreground">اربط رقم واتساب أولًا لتفعيل هذه الخاصية.</p>}
      <p className="text-xs text-muted-foreground">
        الخاصية متوقفة افتراضيًا. يمكنك إيقافها في أي وقت لإيقاف الردود الآلية والتولي اليدوي للمحادثات.
      </p>
      {status.error && <p className="text-xs text-destructive">تعذر قراءة حالة الرد التلقائي؛ حدّث الصفحة وحاول مرة أخرى.</p>}
    </div>
  );
}



function OmdaaTestAccountDiagnostics() {
  const getDiagnostics = useServerFn(getOmdaaTestAccountDiagnostics);
  const [refreshing, setRefreshing] = useState(false);
  const query = useQuery({
    queryKey: ["omdaa-test-account-diagnostics"],
    queryFn: () => getDiagnostics(),
    refetchInterval: 15_000,
    retry: false,
  });
  const data = query.data;

  const label = (value: string | null | undefined): string => ({
    valid: "سليم",
    secret_missing: "سر التوقيع غير مضبوط",
    signature_missing: "التوقيع غير موجود",
    signature_format_invalid: "صيغة التوقيع غير صحيحة",
    signature_mismatch: "التوقيع لا يطابق محتوى الطلب",
    timestamp_missing: "هيدر التوقيت غير موجود",
    timestamp_invalid: "صيغة التوقيت غير صحيحة",
    timestamp_stale: "الطلب أقدم من المسموح",
    timestamp_future: "توقيت الطلب في المستقبل",
    not_checked_untrusted: "لم يُفحص لأن التوقيع مرفوض",
    unverified: "محتوى غير موثّق — لا تتم معالجته",
    unverified_invalid_json: "محتوى غير موثّق وغير صالح",
    parsed: "تم فهم الحدث",
    unsupported_payload: "صيغة حدث غير مدعومة",
    invalid_json: "JSON غير صالح",
    matched: "جلسة معروفة",
    unknown: "معرّف جلسة غير معروف",
    missing: "الحدث لا يحتوي sessionId",
    lookup_failed: "تعذر فحص ربط الجلسة",
    unverified_matched: "معرّف الجلسة يطابق الحساب لكن التوقيع مرفوض",
    unverified_unknown: "جلسة غير معروفة (البيانات غير موثّقة)",
    unverified_missing: "لا يوجد sessionId في البيانات غير الموثّقة",
    unverified_lookup_failed: "تعذر فحص الجلسة غير الموثّقة",
    saved: "تم الحفظ",
    duplicate: "حدث مكرر",
    failed: "فشل",
    queued: "دخل طابور المعالجة",
    state_update_failed: "تعذر تحديث حالة الطابور",
    not_required: "غير مطلوب",
    not_attempted: "لم يبدأ",
    ai_disabled: "الرد الآلي متوقف",
    session_not_connected: "جلسة واتساب غير متصلة",
    missing_session_id: "لا يوجد sessionId",
    subscription_not_allowed: "الخطة لا تسمح بالرد الآلي",
    unsupported_message: "الرسالة ليست نصية أو غير مدعومة",
    ai_provider_error: "خطأ من خدمة الذكاء الاصطناعي",
    ai_empty_reply: "خدمة الذكاء الاصطناعي لم تُرجع ردًا",
    assistant_config_missing: "إعدادات مساعد الذكاء الاصطناعي ناقصة",
    assistant_settings_failed: "تعذر تحميل إعدادات المساعد",
    ai_settings_lookup_failed: "تعذر قراءة إعداد الرد الآلي",
    session_lookup_failed: "تعذر تحديد التاجر من الجلسة",
    incoming_persistence_failed: "تعذر حفظ رسالة العميل",
    conversation_history_failed: "تعذر تحميل سياق المحادثة",
    event_update_failed: "تعذر تحديث سجل الحدث",
    event_claim_failed: "تعذر حجز الحدث للمعالجة",
    event_load_failed: "تعذر تحميل الحدث من قاعدة البيانات",
    already_processing: "الحدث قيد المعالجة بالفعل",
    omdaa_send_rejected: "Omdaa رفض إرسال الرد",
    send_uncertain: "نتيجة إرسال الرد غير مؤكدة",
    processing_error: "خطأ أثناء المعالجة",
  } as Record<string, string>)[value ?? ""] ?? (value || "غير محدد");

  async function refresh() {
    setRefreshing(true);
    try { await query.refetch(); }
    finally { setRefreshing(false); }
  }

  return (
    <div className="space-y-3 rounded-xl border border-primary/30 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-bold">تشخيص استقبال واتساب — الحساب التجريبي</h3>
          <p className="text-xs text-muted-foreground">تحديث تلقائي كل 15 ثانية. يعرض مراحل التوقيع والتوقيت وبنية الحدث، ومعاينة قصيرة للرسالة الموثّقة ونوعها ومعرّفها وآخر 4 أرقام فقط من المرسل. لا يعرض أسرار الربط أو رقم العميل كاملًا.</p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void refresh()} disabled={refreshing || query.isFetching}>
          <RefreshCw className={refreshing || query.isFetching ? "animate-spin" : ""} /> تحديث
        </Button>
      </div>
      {query.isLoading ? (
        <p className="text-sm text-muted-foreground">جارٍ تحميل التشخيص...</p>
      ) : query.error ? (
        <p className="text-sm text-destructive">تعذر تحميل بيانات التشخيص. تأكد من تسجيل الدخول بالحساب التجريبي.</p>
      ) : data ? (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-lg bg-muted/60 p-2 text-sm">
              <span className="block text-xs text-muted-foreground">جلسة واتساب</span>
              <b>{data.session.connected ? "متصلة" : data.session.exists ? "غير متصلة" : "غير موجودة"}</b>
            </div>
            <div className="rounded-lg bg-muted/60 p-2 text-sm">
              <span className="block text-xs text-muted-foreground">الرد الآلي</span>
              <b>{data.ai.enabled ? data.ai.paused ? "متوقف مؤقتًا" : "مفعّل" : "متوقف"}</b>
            </div>
            <div className="rounded-lg bg-muted/60 p-2 text-sm">
              <span className="block text-xs text-muted-foreground">أهلية مزايا الرد</span>
              <b>{data.subscription.allowed ? "متاحة" : "غير متاحة"}</b>
            </div>
            <div className="rounded-lg bg-muted/60 p-2 text-sm">
              <span className="block text-xs text-muted-foreground">الرسائل المحفوظة</span>
              <b>{data.incoming.count}</b>
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="text-sm font-semibold">آخر محاولات الوصول إلى Webhook</h4>
            {data.attempts.length ? data.attempts.slice(0, 10).map((attempt) => (
              <div key={attempt.id} className="space-y-1 rounded-lg border p-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <b dir="ltr">{formatDateTime(attempt.receivedAt)}</b>
                  <span>HTTP {attempt.responseStatus ?? "—"}</span>
                </div>
                <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
                  <span>التوقيع العام: {label(attempt.signatureStatus)}</span>
                  <span>الهيدر الأساسي: {label(attempt.primarySignatureStatus)}</span>
                  <span>الهيدر البديل: {label(attempt.fallbackSignatureStatus)}</span>
                  <span>الهيدر المقبول: {attempt.signatureHeaderUsed || "لا يوجد"}</span>
                  <span>فحص التوقيت: {label(attempt.timestampStatus)}</span>
                  <span>مصدر التوقيت: {attempt.timestampSource || "غير موجود"}</span>
                  <span>عمر الطلب: {attempt.timestampAgeSeconds == null ? "غير متاح" : Math.abs(attempt.timestampAgeSeconds) + " ثانية"}</span>
                  <span>الحدث: {attempt.eventName || "غير معروف"}</span>
                  <span>صيغة البيانات: {label(attempt.payloadStatus)}</span>
                  <span>الجلسة: {label(attempt.sessionMatchStatus)}</span>
                  <span>الحفظ: {label(attempt.persistenceStatus)}</span>
                  <span>الطابور: {label(attempt.queueStatus)}</span>
                  <span>حجم الطلب: {attempt.bodyBytes ?? "غير معروف"} بايت</span>
                  <span>مصدر sessionId: {attempt.sessionIdSource || "غير محدد"}</span>
                  <span>معرّف الرسالة: {attempt.messageIdPresent == null ? "غير مفحوص" : attempt.messageIdPresent ? "موجود" : "غير موجود"}</span>
                  <span>بيانات المرسل: {attempt.senderPresent == null ? "غير مفحوص" : attempt.senderPresent ? "موجودة" : "غير موجودة"}</span>
                  <span>نص الرسالة: {attempt.messageTextPresent == null ? "غير مفحوص" : attempt.messageTextPresent ? "موجود" : "غير موجود"}</span>
                  <span>اتجاه الرسالة: {attempt.fromMeStatus === "true" ? "صادرة من الحساب" : attempt.fromMeStatus === "false" ? "واردة من العميل" : attempt.fromMeStatus === "missing" ? "غير محدد في البيانات" : "قيمة غير متوقعة"}</span>
                  <span>شكل الرسالة: {attempt.messageShape || "غير محدد"}</span>
                  <span>نوع الرسالة: {attempt.messageType || "غير محدد"}</span>
                  <span>معرّف الرسالة: {attempt.providerMessageId || (attempt.messageIdPresent ? "موجود لكن لم يُستخرج" : "غير موجود")}</span>
                  <span>المرسل: {attempt.senderMasked || (attempt.senderPresent ? "موجود — تعذر إخفاؤه" : "غير موجود")}</span>
                </div>
                {attempt.messagePreview ? (
                  <div className="rounded-md bg-muted/60 p-2">
                    <p className="mb-1 font-semibold">معاينة محتوى الرسالة (بعد التحقق من التوقيع)</p>
                    <p className="whitespace-pre-wrap break-words">{attempt.messagePreview}</p>
                  </div>
                ) : null}
                {(attempt.payloadRootKeys?.length || attempt.payloadDataKeys?.length) ? (
                  <details className="pt-1">
                    <summary className="cursor-pointer font-semibold">تفاصيل بنية البيانات</summary>
                    <p className="mt-1 break-words text-muted-foreground">مفاتيح الطلب: {(attempt.payloadRootKeys ?? []).join(" · ") || "—"}</p>
                    <p className="mt-1 break-words text-muted-foreground">مفاتيح data: {(attempt.payloadDataKeys ?? []).join(" · ") || "—"}</p>
                  </details>
                ) : null}
                {attempt.errorCode && <p className="text-destructive" dir="ltr">رمز المشكلة: {attempt.errorCode}</p>}
              </div>
            )) : <p className="text-xs text-muted-foreground">لا توجد محاولات مسجلة حتى الآن.</p>}
            <p className="text-xs text-muted-foreground">
              الطلبات التي لا تحمل sessionId أو لا تطابق جلسة مسجلة تظهر كطلبات غير منسوبة؛ ظهورها لا يثبت أنها تخص جلسة الحساب التجريبي.
            </p>
          </div>

          <div className="space-y-2">
            <h4 className="text-sm font-semibold">معالجة أحداث جلسة الحساب التجريبي</h4>
            {data.events.length ? data.events.slice(0, 8).map((event, index) => (
              <div key={index} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2 text-xs">
                <span><b>{event.event}</b><span className="block text-muted-foreground">{formatDateTime(event.receivedAt)}</span></span>
                <span className="text-end">{label(event.processingStatus)}{event.reasonCode ? <span className="block text-destructive">{label(event.reasonCode)}</span> : null}<span className="block text-muted-foreground">محاولات المعالجة: {event.processingAttempts ?? 0}</span>{event.processedAt ? <span className="block text-muted-foreground">انتهت المعالجة: {formatDateTime(event.processedAt)}</span> : null}</span>
              </div>
            )) : <p className="text-xs text-muted-foreground">لم يُحفظ أي حدث مرتبط بجلسة الحساب التجريبي حتى الآن.</p>}
          </div>

          <div className="space-y-2">
            <h4 className="text-sm font-semibold">حفظ الرسائل الواردة</h4>
            {data.incoming.recent.length ? data.incoming.recent.map((message, index) => (
              <div key={index} className="flex items-center justify-between rounded-lg border p-2 text-xs">
                <span>{formatDateTime(message.createdAt)}</span>
                <span>{label(message.status)}{message.hasError ? " · يوجد خطأ" : ""}</span>
              </div>
            )) : <p className="text-xs text-muted-foreground">لم تُحفظ رسائل واردة للحساب التجريبي.</p>}
          </div>
        </>
      ) : null}
    </div>
  );
}

function decodeApplicationServerKey(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function PushNotificationsPanel({ userId, isPlatformOwner }: { userId: string; isPlatformOwner: boolean }) {
  const getPublicKey = useServerFn(getPushPublicKey);
  const getDeviceState = useServerFn(getPushSubscriptionState);
  const saveSubscription = useServerFn(savePushSubscription);
  const setSubscriptionEnabled = useServerFn(setPushSubscriptionEnabled);
  const getPreferences = useServerFn(getNotificationPreferences);
  const setPreference = useServerFn(setNotificationPreference);
  const sendTest = useServerFn(sendPushTestNotification);
  const qc = useQueryClient();
  const [endpoint, setEndpoint] = useState("");
  const [supported, setSupported] = useState(true);
  const [iosNeedsInstall, setIosNeedsInstall] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");
  const [busy, setBusy] = useState(false);
  const publicKey = useQuery({
    queryKey: ["push-public-key"],
    queryFn: () => getPublicKey(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const device = useQuery({
    queryKey: ["push-device-state", userId, isPlatformOwner ? "owner" : "merchant", endpoint],
    queryFn: () => getDeviceState({ data: { endpoint } }),
    enabled: !!endpoint,
    retry: false,
  });
  const preferences = useQuery({
    queryKey: ["notification-preferences", userId, isPlatformOwner ? "owner" : "merchant"],
    queryFn: () => getPreferences(),
    staleTime: 60_000,
    retry: false,
  });
  const history = useQuery({
    queryKey: ["user-notifications", userId, isPlatformOwner ? "owner" : "merchant"],
    queryFn: async () => {
      let query = (supabase as any).from("user_notifications")
        .select("id,title,body,category,created_at")
        .eq("audience", isPlatformOwner ? "owner" : "merchant");
      if (isPlatformOwner) {
        query = query.is("tenant_id", null);
      } else {
        const { data: tenantId, error: tenantError } = await (supabase as any).rpc("current_tenant_id");
        if (tenantError) throw tenantError;
        if (typeof tenantId !== "string" || !tenantId) throw new Error("لا يوجد نشاط نشط مرتبط بهذا الحساب");
        query = query.eq("tenant_id", tenantId);
      }
      const { data, error } = await query
        .order("created_at", { ascending: false })
        .limit(5);
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 30_000,
    retry: false,
  });

  useEffect(() => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      setSupported(false);
      setPermission("unsupported");
      return;
    }
    setPermission(Notification.permission);
    setIosNeedsInstall(
      /iphone|ipad|ipod/i.test(navigator.userAgent)
      && !window.matchMedia("(display-mode: standalone)").matches
      && !(navigator as Navigator & { standalone?: boolean }).standalone,
    );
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
  type PreferenceCategory =
    | "subscription_status" | "subscription_reminder" | "whatsapp_status" | "scheduled_invoice_batch"
    | "invoice_created" | "customer_activity" | "line_activity"
    | "merchant_application" | "subscription_request" | "capacity_request"
    | "problem_report" | "payment_proof";
  const preferenceOptions: Array<[PreferenceCategory, string]> = isPlatformOwner ? [
    ["merchant_application", "طلبات انضمام التجار"],
    ["subscription_request", "طلبات الاشتراك والتجديد"],
    ["capacity_request", "طلبات زيادة السعة"],
    ["problem_report", "بلاغات المشكلات"],
    ["payment_proof", "إثباتات الدفع"],
  ] : [
    ["subscription_status", "حالة الاشتراك"],
    ["subscription_reminder", "تذكير بموعد انتهاء الاشتراك"],
    ["whatsapp_status", "حالة رسائل واتساب"],
    ["scheduled_invoice_batch", "نزول فواتير العملاء يوم 12 و28"],
    ["invoice_created", "إصدار فاتورة جديدة"],
    ["customer_activity", "إضافة عميل جديد"],
    ["line_activity", "إضافة خط جديد"],
  ];

  async function testPush() {
    if (busy || !enabled) return;
    setBusy(true);
    try {
      const result = await sendTest({ data: { endpoint } });
      if (result.sent > 0) toast.success("تم إرسال إشعار تجريبي إلى هذا الجهاز");
      else toast.error("لم يتم العثور على جهاز نشط لاستقبال الإشعار");
    } catch (error) {
      toast.error(arabicError(error));
    } finally {
      setBusy(false);
    }
  }

  async function togglePush() {
    if (busy) return;
    setBusy(true);
    try {
      if (!supported) throw new Error("المتصفح الحالي لا يدعم إشعارات الويب");
      if (iosNeedsInstall) throw new Error("على الآيفون ثبّت التطبيق على الشاشة الرئيسية أولًا، ثم افتحه منها");
      if (permission === "denied") throw new Error("إذن الإشعارات مرفوض من إعدادات المتصفح؛ غيّره إلى سماح");
      if (endpoint && registered && enabled) {
        await setSubscriptionEnabled({ data: { endpoint, enabled: false } });
        await qc.invalidateQueries({ queryKey: ["push-device-state", userId, isPlatformOwner ? "owner" : "merchant", endpoint] });
        toast.success("تم إيقاف الإشعارات على هذا الجهاز");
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
      let existingSubscription = await registration.pushManager.getSubscription();

      // A provider can permanently expire an endpoint (HTTP 404/410). The server
      // disables that row, so simply flipping its database flag back on would
      // keep retrying the same dead browser endpoint. Create a fresh endpoint
      // whenever a previously registered device is being re-enabled.
      if (endpoint && registered && !enabled && existingSubscription) {
        await existingSubscription.unsubscribe();
        existingSubscription = null;
      }

      const subscription = existingSubscription
        ?? await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeApplicationServerKey(publicKey.data) as BufferSource,
        });
      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.["p256dh"] || !json.keys["auth"]) {
        throw new Error("تعذر قراءة بيانات اشتراك هذا الجهاز");
      }
      await saveSubscription({
        data: {
          endpoint: json.endpoint,
          expirationTime: subscription.expirationTime,
          keys: { p256dh: json.keys["p256dh"], auth: json.keys["auth"] },
          userAgent: navigator.userAgent,
        },
      });
      setEndpoint(json.endpoint);
      await qc.invalidateQueries({ queryKey: ["push-device-state", userId, isPlatformOwner ? "owner" : "merchant", json.endpoint] });
      toast.success("تم تفعيل إشعارات الموبايل على هذا الجهاز");
    } catch (error) {
      toast.error(arabicError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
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
          <Button type="button" onClick={() => void togglePush()} disabled={busy || publicKey.isLoading || (!publicKey.data && !registered)}>
            {busy ? <Loader2 className="animate-spin" /> : <Bell />}
            {enabled ? "إيقاف على هذا الجهاز" : registered ? "تشغيل الإشعارات" : "تفعيل الإشعارات"}
          </Button>
        </div>
      )}

      {enabled && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void testPush()}>إرسال إشعار تجريبي لهذا الجهاز</Button>}
      <div className="space-y-2 border-t pt-3">
        <p className="text-sm font-semibold">اختيار أنواع الإشعارات</p>
        <p className="text-xs text-muted-foreground">تقدر توقف نوع معين من التنبيهات من غير ما توقف باقي الإشعارات.</p>
        {preferences.isLoading ? (
          <p className="text-xs text-muted-foreground">جارٍ تحميل التفضيلات...</p>
        ) : preferences.error ? (
          <p className="text-xs text-destructive">تعذر تحميل تفضيلات الإشعارات.</p>
        ) : (
          <div className="space-y-2">
            {preferenceOptions.map(([category, label]) => (
              <label key={category} className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
                <span>{label}</span>
                <Switch
                  checked={preferences.data?.[category] ?? true}
                  disabled={preferences.isFetching}
                  onCheckedChange={async (enabled) => {
                    try {
                      await setPreference({ data: { category, enabled } });
                      await qc.invalidateQueries({ queryKey: ["notification-preferences", userId, isPlatformOwner ? "owner" : "merchant"] });
                    } catch (error) {
                      toast.error(arabicError(error));
                    }
                  }}
                />
              </label>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-2 border-t pt-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-semibold">آخر الإشعارات</p>
          <Button type="button" size="icon" variant="ghost" onClick={() => void history.refetch()} disabled={history.isFetching} aria-label="تحديث الإشعارات">
            <RefreshCw className={history.isFetching ? "size-4 animate-spin" : "size-4"} />
          </Button>
        </div>
        {history.isLoading ? (
          <p className="text-xs text-muted-foreground">جارٍ تحميل الإشعارات...</p>
        ) : history.error ? (
          <p className="text-xs text-destructive">تعذر تحميل سجل الإشعارات.</p>
        ) : (history.data?.length ?? 0) === 0 ? (
          <p className="rounded-lg bg-muted p-3 text-xs text-muted-foreground">لا توجد إشعارات حتى الآن.</p>
        ) : (
          <div className="space-y-2">
            {(history.data ?? []).map((item: { id: string; title: string; body: string; category: string; created_at: string }) => {
              const categoryLabels: Record<string, string> = {
                invoice_created: "الفواتير",
                subscription_status: "حالة الاشتراك",
                subscription_reminder: "تذكير الاشتراك",
                customer_activity: "نشاط العملاء",
                line_activity: "نشاط الخطوط",
                whatsapp_status: "حالة واتساب",
                merchant_application: "طلب الانضمام",
                subscription_request: "طلب اشتراك أو تجديد",
                capacity_request: "طلب زيادة السعة",
                problem_report: "بلاغ دعم",
                payment_proof: "إثبات دفع",
                platform_announcement: "إعلان المنصة",
                scheduled_invoice_batch: "نزول فواتير العملاء",
              };
              return (
                <div key={item.id} className="rounded-lg border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold">{item.title}</p>
                    <span className="rounded-full bg-muted px-2 py-1 text-[10px] text-muted-foreground">{categoryLabels[item.category] ?? "إشعار"}</span>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{item.body}</p>
                  <p className="mt-2 text-[11px] text-muted-foreground">{formatDateTime(item.created_at)}</p>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <p className="text-xs text-muted-foreground">إيقاف الإشعارات من هنا لا يحذف بيانات الجهاز. وتسجيل الخروج وحده لا يوقفها.</p>
    </div>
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
