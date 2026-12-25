import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, User, Info, MessageSquare, Building2, Loader2, KeyRound, FileText, MessageCircle, CheckCircle2, XCircle, RefreshCw, Send, Smartphone, LogOut, Trash2, AlertTriangle, Bell, ShieldCheck, Megaphone, Rocket, CreditCard } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { whatsappStatus, whatsappConnect, whatsappDisconnect, listWhatsappConnections, assignWhatsappConnection } from "@/lib/whatsapp.functions";
import { whatsappAiStatus, setWhatsappAiEnabled, whatsappAiLastMessage } from "@/lib/whatsapp-ai/settings.functions";
import { getPushPublicKey, getPushSubscriptionState, savePushSubscription, setPushSubscriptionEnabled, getNotificationPreferences, setNotificationPreference, sendPushTestNotification, getAppNotificationsEnabled, setAppNotificationsEnabled } from "@/lib/push.functions";
import { useWhatsApp } from "@/components/app/use-whatsapp";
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
import { MerchantBackupSection } from "@/components/app/merchant-backup-section";
import { PlatformWhatsAppPanel } from "@/components/app/platform-whatsapp-panel";
import { PlatformTemplatesPanel } from "@/components/app/platform-templates-panel";
import { PlatformPlansPanel } from "@/components/app/platform-plans-panel";
import { MerchantContactCard } from "@/components/app/merchant-contact-card";
import { formatDate, formatDateTime } from "@/lib/rules";
import { tenantContextQuery } from "@/lib/tenant-context";
import { digitsOnly } from "@/lib/numeric-input";
import { downloadPlatformBackup, platformBackupStatus } from "@/lib/platform-backup.functions";
import { PlatformRestorePanel } from "@/components/app/platform-restore-panel";
const PlatformAnnouncementsPanel = lazy(() => import("@/components/app/platform-announcements-panel").then((module) => ({ default: module.PlatformAnnouncementsPanel })));
const PlatformReleases = lazy(() => import("@/routes/_authenticated/platform.releases").then((module) => ({ default: module.PlatformReleases })));

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({ meta: [{ title: "الإعدادات | Net Lite" }, { name: "description", content: "الإعدادات وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "الإعدادات | Net Lite" }, { property: "og:description", content: "الإعدادات وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: SettingsPage,
});

const SECTION_HELP: Record<string, string> = {
  "الحساب والأمان": "إدارة بريد الدخول وكلمة المرور، وتسجيل الخروج، وإجراءات حماية الحساب.",
  "إشعارات الموبايل": "تفعيل إشعارات الهاتف واختيار التنبيهات التي تريد استقبالها ومراجعة آخر إشعار.",
  "أسعار وخصومات الاشتراك": "ضبط سعر اشتراك التجار والخصومات وحالة مجانية المنصة.",
  "طريقة دفع اشتراك المنصة": "تحديد وسيلة التحويل التي تظهر للتجار عند طلب الاشتراك أو التجديد.",
  "تغيير كلمة المرور": "تحديث كلمة مرور الحساب بعد التأكد من كلمة المرور الحالية.",
  "بيانات النشاط والفواتير": "تعديل بيانات نشاطك وبيانات الدفع التي تظهر للعملاء وإعدادات الفواتير.",
  "قوالب الرسائل": "تخصيص نصوص رسائل الدفع والحجز وتأكيد استلام المبلغ.",
  "النسخ الاحتياطي": "نزّل نسخة من بيانات نشاطك على جهازك مرة كل 24 ساعة، أو استورد نسخة إلى مساحة العمل الحالية.",
  "ربط واتساب نت لايت": "ربط رقم واتساب الخاص بالنشاط والتحكم في طريقة إرسال الرسائل.",
};

function Section({ icon: Icon, title, children }: { icon: typeof User; title: string; children: React.ReactNode }) {
  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <Icon className="size-5" /> {title}
        </h2>
        {SECTION_HELP[title] && <InfoHint text={SECTION_HELP[title]} label={title} />}
      </div>
      {children}
    </Card>
  );
}

function InfoHint({ text, label }: { text: string; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex shrink-0">
      <button
        type="button"
        aria-label={`معلومات عن ${label}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Info className="size-4" />
      </button>
      {open && (
        <span role="status" className="absolute end-0 top-8 z-50 w-64 max-w-[80vw] rounded-lg border bg-popover p-3 text-xs font-normal leading-5 text-popover-foreground shadow-lg">
          {text}
        </span>
      )}
    </span>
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
  const [activeSection, setActiveSection] = useState<"account" | "password" | "business" | "whatsapp" | "templates" | "install" | "backup" | "merchantBackup" | "notifications" | "announcements" | "releases" | "platformPayments" | "platformBilling" | "platformWhatsapp" | "platformTemplates" | "legal" | null>(null);
  const user = useQuery({ queryKey: ["me"], queryFn: async () => (await supabase.auth.getSession()).data.session?.user ?? null });
  const platformOwner = useQuery({
    queryKey: ["platform-owner"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("is_owner");
      if (error) throw new Error(arabicError(error));
      return !!data;
    },
    staleTime: 5 * 60_000,
  });
  const platformPaymentMethods = useQuery({
    queryKey: ["platform-payment-methods"],
    enabled: platformOwner.data === true,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("platform_payment_methods")
        .select("*")
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true });
      if (error) throw new Error(arabicError(error));
      return data ?? [];
    },
    staleTime: 30_000,
  });
  const platformFreeMode = useQuery({
    queryKey: ["platform-free-mode-settings"],
    enabled: platformOwner.data === false,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("platform_billing_settings")
        .select("free_mode")
        .eq("id", true)
        .single();
      if (error) throw new Error(arabicError(error));
      return data?.free_mode === true;
    },
    staleTime: 15_000,
  });
  const platformBillingSettings = useQuery({
    queryKey: ["platform-billing-settings"],
    enabled: platformOwner.data === true,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("platform_billing_settings")
        .select("discount_percent,discount_audience,free_mode")
        .eq("id", true)
        .single();
      if (error) throw new Error(arabicError(error));
      return data;
    },
    staleTime: 15_000,
  });
  // Never load merchant workspace settings for the platform owner.
  const sq = useQuery({ ...settingsQuery(), enabled: platformOwner.data === false });
  const tenantContext = useQuery(tenantContextQuery());
  const invoiceTenant = useQuery({
    queryKey: ["invoice-feature-tenant"],
    enabled: platformOwner.data === false && tenantContext.isSuccess,
    queryFn: async () => tenantContext.data?.current_tenant_id ?? null,
    staleTime: 5 * 60_000,
  });
  const invoiceTestTenant = useQuery({
    queryKey: ["invoice-feature-test-tenant", invoiceTenant.data],
    enabled: platformOwner.data === false && !!invoiceTenant.data,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("is_platform_test_tenant");
      if (error) throw new Error(arabicError(error));
      return data === true;
    },
    staleTime: 5 * 60_000,
  });
  const invoiceSubscription = useQuery({
    queryKey: ["invoice-feature-subscription", invoiceTenant.data],
    enabled: platformOwner.data === false && !!invoiceTenant.data && invoiceTestTenant.data === false,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("platform_subscriptions")
        .select("status,ends_at,trial_ends_at")
        .eq("tenant_id", invoiceTenant.data)
        .maybeSingle();
      if (error) throw new Error(arabicError(error));
      return data;
    },
    staleTime: 30_000,
  });
  const invoiceFeatureCheckLoading = platformOwner.data === false && (
    invoiceTenant.isLoading ||
    (!!invoiceTenant.data && invoiceTestTenant.isLoading) ||
    (invoiceTestTenant.data === false && invoiceSubscription.isLoading) ||
    platformFreeMode.isLoading
  );
  const invoiceFeatureCheckFailed = invoiceTenant.isError || invoiceTestTenant.isError || invoiceSubscription.isError || platformFreeMode.isError;
  const invoiceFeatureSubscription = invoiceSubscription.data;
  const invoiceFeatureAccess = platformFreeMode.data === true || invoiceTestTenant.data === true ||
    (invoiceFeatureSubscription?.status === "active" &&
      !!invoiceFeatureSubscription.ends_at &&
      new Date(invoiceFeatureSubscription.ends_at).getTime() > Date.now()) ||
    (invoiceFeatureSubscription?.status === "free" &&
      !!invoiceFeatureSubscription.trial_ends_at &&
      new Date(invoiceFeatureSubscription.trial_ends_at).getTime() > Date.now());
  const tenantMembership = useQuery({
    queryKey: ["account-tenant-membership", user.data?.id],
    enabled: !!user.data?.id && platformOwner.data === false,
    queryFn: async () => {
      const tenantId = tenantContext.data?.current_tenant_id;
      if (!tenantId) throw new Error("تعذر تحديد النشاط الحالي");
      const { data, error } = await supabase
        .from("tenant_memberships")
        .select("role, status")
        .eq("user_id", user.data!.id)
        .eq("tenant_id", tenantId)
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
  const [importError, setImportError] = useState<string | null>(null);
  const [result, setResult] = useState<Record<string, Record<string, number>> | null>(null);
  const [exporting, setExporting] = useState(false);
  const [fullBackupBusy, setFullBackupBusy] = useState(false);
  const [pdfExporting, setPdfExporting] = useState(false);
  const [platformPaymentForm, setPlatformPaymentForm] = useState({
    name: "",
    method_type: "instapay" as "instapay" | "wallet" | "bank",
    account_number: "",
    instructions: "",
    is_active: true,
  });
  const [savingPlatformPayment, setSavingPlatformPayment] = useState(false);
  const [platformBillingForm, setPlatformBillingForm] = useState({
    discount_percent: "0",
    discount_audience: "none" as "none" | "new" | "existing" | "all",
  });
  const [savingPlatformBilling, setSavingPlatformBilling] = useState(false);
  const [pw, setPw] = useState({ current: "", next: "" });
  const [resetBusy, setResetBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteProgressMessage, setDeleteProgressMessage] = useState("");

  useEffect(() => {
    if (platformBillingSettings.data) {
      setPlatformBillingForm({
        discount_percent: String(platformBillingSettings.data.discount_percent ?? 0),
        discount_audience: platformBillingSettings.data.discount_audience ?? "none",
      });
    }
  }, [platformBillingSettings.data]);

  useEffect(() => {
    const methods = platformPaymentMethods.data ?? [];
    const configured = methods.find((method: any) => method.is_active) ?? methods[0];
    if (configured) {
      setPlatformPaymentForm({
        name: configured.name ?? "",
        method_type: configured.method_type ?? "instapay",
        account_number: configured.account_number ?? "",
        instructions: configured.instructions ?? "",
        is_active: configured.is_active === true,
      });
    }
  }, [platformPaymentMethods.data]);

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

  if (sq.isLoading || platformOwner.isLoading || invoiceFeatureCheckLoading) return <Loading />;
  if (platformOwner.isError) return <div className="p-6 text-center text-sm text-destructive">تعذر التحقق من صلاحيات الحساب. حدّث الصفحة أو سجّل الدخول مرة أخرى.</div>;

  async function savePlatformBillingSettings(e: React.FormEvent) {
    e.preventDefault();
    const discount = Number(platformBillingForm.discount_percent);
    if (!Number.isFinite(discount) || discount < 0 || discount > 100) return void toast.error("نسبة الخصم لازم تكون من 0 إلى 100.");
    setSavingPlatformBilling(true);
    try {
      const { error } = await (supabase as any)
        .from("platform_billing_settings")
        .update({
          discount_percent: discount,
          discount_audience: discount > 0 ? platformBillingForm.discount_audience : "none",
        })
        .eq("id", true);
      if (error) throw error;
      toast.success("تم حفظ أسعار وخصومات الاشتراك.");
      await platformBillingSettings.refetch();
    } catch (error) {
      toast.error(arabicError(error));
    } finally {
      setSavingPlatformBilling(false);
    }
  }

  async function togglePlatformFreeMode() {
    const enabled = platformBillingSettings.data?.free_mode !== true;
    const warning = enabled
      ? "تأكيد جعل المنصة مجانية بالكامل؟ كل التجار، حتى أصحاب الاشتراكات المنتهية، سيستخدمون كل المميزات بلا حد للعملاء. لن تُحذف أي بيانات أو تُمدد الاشتراكات، وسيتم تجميد المدد حتى إلغاء الوضع."
      : "تأكيد إلغاء مجانية المنصة؟ ستعود كل الاشتراكات لحالتها السابقة، وستُستكمل المدد من النقطة التي توقفت عندها.";
    if (!window.confirm(warning)) return;
    setSavingPlatformBilling(true);
    try {
      const { error } = await (supabase as any)
        .from("platform_billing_settings")
        .update({ free_mode: enabled })
        .eq("id", true);
      if (error) throw error;
      toast.success(enabled ? "المنصة أصبحت مجانية بالكامل." : "تم إلغاء وضع المجانية واستئناف مدد الاشتراكات.");
      await platformBillingSettings.refetch();
    } catch (error) {
      toast.error(arabicError(error));
    } finally {
      setSavingPlatformBilling(false);
    }
  }

  async function readImportFile(file: File): Promise<string> {
    // FileReader is used instead of File.text() for broader compatibility with
    // Android file pickers and embedded browsers.
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("تعذر تحويل الملف إلى نص قابل للقراءة"));
      reader.onerror = () => reject(new Error("تعذرت قراءة الملف من الجهاز. جرّب اختيار الملف مرة أخرى."));
      reader.onabort = () => reject(new Error("تم إلغاء قراءة الملف قبل اكتمالها."));
      reader.readAsText(file, "UTF-8");
    });
  }

  async function onFile(file: File) {
    setImportError(null);
    setPending(null);
    try {
      if (!file.size) throw new Error("الملف فارغ");
      if (file.size > 8 * 1024 * 1024) throw new Error("حجم الملف أكبر من الحد المسموح (8 ميجابايت)");
      const fileName = file.name.toLowerCase();
      if (!fileName.endsWith(".json") && !fileName.endsWith(".csv")) {
        throw new Error("اختار ملف JSON للنسخة الاحتياطية أو CSV للباقات فقط");
      }
      const text = await readImportFile(file);
      let payload: Payload;
      if (fileName.endsWith(".csv")) {
        const rows = parseCSV(text);
        if (!rows.length || !("price" in rows[0]!)) throw new Error("ملف CSV غير معروف — المدعوم ملف الباقات بالأعمدة (name, price, size_gb, type)");
        payload = { packages: rows };
      } else {
        const parsed: unknown = JSON.parse(text);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("محتوى ملف JSON غير صالح؛ يجب أن يحتوي على كائن النسخة الاحتياطية");
        }
        const source = parsed as Payload;
        // Keep backup metadata (format and tenant_id) so the database can
        // verify that a merchant is restoring their own export.
        payload = {
          ...source,
          packages: source.packages ?? [],
          family_lines: source.family_lines ?? source.family_groups ?? [],
          customers: source.customers ?? [],
          subscriptions: source.subscriptions ?? [],
          invoices: source.invoices ?? [],
          settings: source.settings ?? null,
        };
        for (const key of ["packages", "family_lines", "customers", "subscriptions", "invoices"]) {
          if (!Array.isArray(payload[key])) throw new Error("تنسيق بيانات النسخة الاحتياطية غير صالح");
        }
        if (payload.settings !== null && (typeof payload.settings !== "object" || Array.isArray(payload.settings))) {
          throw new Error("إعدادات النسخة الاحتياطية غير صالحة");
        }
        if (!Object.keys(payload).some((key) => ["packages", "family_lines", "customers", "subscriptions", "invoices"].includes(key) && Array.isArray(payload[key]) && payload[key].length > 0)) {
          throw new Error("الملف لا يحتوي على بيانات قابلة للاستيراد");
        }
      }
      setResult(null);
      setPending({ name: file.name, payload });
    } catch (e) {
      const message = e instanceof SyntaxError ? "الملف ليس JSON صحيحًا أو محفوظًا بترميز غير مدعوم" : arabicError(e);
      setImportError(message);
      toast.error(message);
    }
  }

  async function doImport() {
    if (!pending) return;
    setImporting(true);
    setImportError(null);
    try {
      const r = platformOwner.data ? await importBackup(pending.payload) : await importMerchantBackup(pending.payload);
      setResult(r);
      setPending(null);
      toast.success("تم الاستيراد بنجاح");
      await refreshData(qc);
    } catch (e) {
      const message = arabicError(e);
      setImportError(message);
      toast.error(message);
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
  const backupStatus = useQuery({
    queryKey: ["platform-backup-status"],
    enabled: platformOwner.data === true,
    queryFn: () => platformBackupStatus(),
    staleTime: 30_000,
  });
  async function downloadFullBackup() {
    setFullBackupBusy(true);
    try {
      const result = await downloadPlatformBackup();
      // gzip in the browser: the server sends JSON, the owner gets a .json.gz.
      const compressed = "CompressionStream" in window
        ? await new Response(new Blob([result.content]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()
        : null;
      const blob = compressed
        ? new Blob([compressed], { type: "application/gzip" })
        : new Blob([result.content], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = compressed ? result.filename.replace(/\.json$/, ".json.gz") : result.filename;
      link.click();
      URL.revokeObjectURL(url);
      toast.success("تم تنزيل النسخة: " + result.rows + " صف من " + result.tables + " جدول و" + result.accounts + " حساب تاجر.");
      await backupStatus.refetch();
    } catch (error) {
      toast.error(arabicError(error));
    } finally {
      setFullBackupBusy(false);
    }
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
          return escapeHtml((key.endsWith("_at") ? formatDateTime(String(value)) : formatDate(String(value))));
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
      </style></head><body><header><h1>النسخة الاحتياطية لبيانات النشاط</h1><p>${escapeHtml(businessName)}</p><p>تاريخ إنشاء النسخة: ${escapeHtml(formatDateTime(new Date().toISOString()))}</p></header>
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

  async function savePlatformPaymentMethod(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = platformPaymentForm.name.trim();
    const accountNumber = platformPaymentForm.account_number.trim();
    if (!name) return void toast.error("اكتب اسم طريقة الدفع");
    if (!accountNumber) return void toast.error("اكتب رقم التحويل أو الحساب البنكي");
    setSavingPlatformPayment(true);
    try {
      const db = supabase as any;
      const methods = platformPaymentMethods.data ?? [];
      const current = methods.find((method: any) => method.is_active) ?? methods[0];
      const payload = {
        name,
        method_type: platformPaymentForm.method_type,
        account_number: accountNumber,
        instructions: platformPaymentForm.instructions.trim(),
        is_active: platformPaymentForm.is_active,
        sort_order: 0,
        updated_at: new Date().toISOString(),
      };
      if (current) {
        const { error } = await db.from("platform_payment_methods").update(payload).eq("id", current.id);
        if (error) throw error;
        const otherIds = methods.filter((method: any) => method.id !== current.id).map((method: any) => method.id);
        if (otherIds.length) {
          const { error: deactivateError } = await db.from("platform_payment_methods")
            .update({ is_active: false, updated_at: new Date().toISOString() })
            .in("id", otherIds);
          if (deactivateError) throw deactivateError;
        }
      } else {
        const { error } = await db.from("platform_payment_methods").insert(payload);
        if (error) throw error;
      }
      await qc.invalidateQueries({ queryKey: ["platform-payment-methods"] });
      toast.success("تم حفظ طريقة دفع اشتراك المنصة");
    } catch (error) {
      toast.error(arabicError(error));
    } finally {
      setSavingPlatformPayment(false);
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
      <PageHeader title={platformOwner.data ? "إعدادات المنصة" : "الإعدادات"} />
      {activeSection === null ? (
        <div className="flex flex-col gap-1.5">
          <button type="button" onClick={() => setActiveSection("account")} className="nl-liquid-card flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><User className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">الحساب والأمان</b><small className="block truncate text-xs leading-4 text-muted-foreground">البريد الإلكتروني وكلمة المرور وتسجيل الخروج</small></span></button>
          {!platformOwner.data && <button type="button" onClick={() => setActiveSection("business")} className="nl-liquid-card flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><Building2 className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">بيانات النشاط والفواتير</b><small className="block truncate text-xs leading-4 text-muted-foreground">بيانات النشاط وطرق الدفع وإعدادات الفواتير</small></span></button>}
          {!platformOwner.data && <button type="button" onClick={() => setActiveSection("whatsapp")} className="nl-liquid-card flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><MessageCircle className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">إعدادات واتساب</b><small className="block truncate text-xs leading-4 text-muted-foreground">الاتصال والإرسال التلقائي وإعدادات الاختبار</small></span></button>}
          {!platformOwner.data && <button type="button" onClick={() => setActiveSection("templates")} className="nl-liquid-card flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><MessageSquare className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">قوالب الرسائل</b><small className="block truncate text-xs leading-4 text-muted-foreground">رسائل الدفع والحجز وتأكيد استلام المبلغ</small></span></button>}
          {!platformOwner.data && <button type="button" onClick={() => setActiveSection("install")} className="nl-liquid-card flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><Smartphone className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">تثبيت التطبيق</b><small className="block truncate text-xs leading-4 text-muted-foreground">تثبيت Net Lite على الهاتف</small></span></button>}
          <button type="button" onClick={() => setActiveSection("notifications")} className="nl-liquid-card flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><Bell className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">إشعارات الموبايل</b><small className="block truncate text-xs leading-4 text-muted-foreground">تفعيل الإشعارات والتحكم في أنواعها وسجل آخر 5 إشعارات</small></span></button>
          {platformOwner.data === true && <button type="button" onClick={() => setActiveSection("announcements")} className="nl-liquid-card flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><Megaphone className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">إعلانات التجار</b><small className="block truncate text-xs leading-4 text-muted-foreground">إرسال إعلان للتجار النشطين ومراجعة آخر إعلان مرسل</small></span></button>}
          {!platformOwner.data && <button type="button" onClick={() => setActiveSection("merchantBackup")} className="nl-liquid-card flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><FileText className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">النسخ الاحتياطي</b><small className="block truncate text-xs leading-4 text-muted-foreground">نسخة PDF من بياناتك على جهازك مرة كل 24 ساعة</small></span></button>}
          {platformOwner.data === true && <button type="button" onClick={() => setActiveSection("releases")} className="nl-liquid-card flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><Rocket className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">إدارة التحديثات</b><small className="block truncate text-xs leading-4 text-muted-foreground">التحكم في وضع صيانة الموقع واستثناء التجار وإدارة التحديثات</small></span></button>}
          {platformOwner.data === true && <button type="button" onClick={() => setActiveSection("platformBilling")} className="nl-liquid-card flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><CreditCard className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">أسعار وخصومات الاشتراك</b><small className="block truncate text-xs leading-4 text-muted-foreground">تحديد الخصومات والتحكم في مجانية المنصة بالكامل</small></span></button>}
          {platformOwner.data === true && <button type="button" onClick={() => setActiveSection("platformWhatsapp")} className="nl-liquid-card flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><MessageCircle className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">رابط الواتساب</b><small className="block truncate text-xs leading-4 text-muted-foreground">ربط رقم المنصة، رقم تنبيهات المالك، وتشغيل أو إيقاف كل نوع رسالة</small></span></button>}
          {platformOwner.data === true && <button type="button" onClick={() => setActiveSection("platformTemplates")} className="nl-liquid-card flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><MessageSquare className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">القوالب</b><small className="block truncate text-xs leading-4 text-muted-foreground">تعديل نصوص رسائل الواتساب ومعاينتها واستعادة الأصل</small></span></button>}
          {platformOwner.data === true && <button type="button" onClick={() => setActiveSection("platformPayments")} className="nl-liquid-card flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><CreditCard className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">طريقة دفع اشتراك المنصة</b><small className="block truncate text-xs leading-4 text-muted-foreground">تعديل بيانات التحويل والتعليمات التي تظهر للتجار</small></span></button>}
          {platformOwner.data === true && <button type="button" onClick={() => setActiveSection("backup")} className="nl-liquid-card flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><FileText className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">النسخ الاحتياطي</b><small className="block truncate text-xs leading-4 text-muted-foreground">إدارة واستيراد النسخ الاحتياطية</small></span></button>}
          {platformOwner.data === false && <button type="button" onClick={() => setActiveSection("legal")} className="nl-liquid-card flex min-h-[54px] items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start hover:bg-muted/60"><ShieldCheck className="size-5 shrink-0" /><span className="min-w-0"><b className="block text-sm leading-5">الشروط والأحكام ودليل الاستخدام</b><small className="block truncate text-xs leading-4 text-muted-foreground">راجع شروط المنصة أو تعرّف على وظيفة كل قسم</small></span></button>}
        </div>
      ) : <Button type="button" variant="outline" onClick={() => setActiveSection(activeSection === "password" ? "account" : null)}>
        {activeSection === "password" ? "→ رجوع إلى الحساب والأمان" : "→ رجوع إلى أقسام الإعدادات"}
      </Button>}

      {activeSection === "account" && platformOwner.data === false && <MerchantContactCard />}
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
            // A hard navigation avoids racing the SIGNED_OUT router invalidation
            // against the protected route's beforeLoad redirect.
            window.location.replace("/auth");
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
      {activeSection === "merchantBackup" && platformOwner.data === false && <Section icon={FileText} title="النسخ الاحتياطي"><MerchantBackupSection /></Section>}
      {activeSection === "announcements" && platformOwner.data === true && <Section icon={Megaphone} title="إعلانات التجار"><Suspense fallback={<Loading label="جارٍ تحميل الإعلانات..." />}><PlatformAnnouncementsPanel /></Suspense></Section>}
      {activeSection === "releases" && platformOwner.data === true && <Suspense fallback={<Loading label="جارٍ تحميل إدارة التحديثات..." />}><PlatformReleases embedded /></Suspense>}
      {activeSection === "platformBilling" && platformOwner.data === true && <Section icon={CreditCard} title="أسعار وخصومات الاشتراك">
        {platformBillingSettings.isLoading ? <p className="text-sm text-muted-foreground">جارٍ تحميل إعدادات التسعير...</p> : platformBillingSettings.error ? (
          <div className="space-y-2 rounded-lg border border-destructive/30 p-3 text-sm text-destructive">
            <p>تعذر تحميل إعدادات التسعير.</p>
            <Button type="button" variant="outline" onClick={() => void platformBillingSettings.refetch()}>إعادة المحاولة</Button>
          </div>
        ) : <>
          <form className="grid gap-3" onSubmit={savePlatformBillingSettings}>
            <Field label="نسبة الخصم (%)" info="نسبة التخفيض التي تُخصم من قيمة الاشتراك قبل تحصيلها.">
              <Input type="number" min="0" max="100" step="0.01" inputMode="decimal" dir="ltr" value={platformBillingForm.discount_percent} onChange={(e) => setPlatformBillingForm((v) => ({ ...v, discount_percent: e.target.value }))} />
            </Field>
            <Field label="الخصم يتطبق على مين؟" info="حدد إذا كان الخصم للتجار الجدد أو الحاليين أو للجميع.">
              <select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={platformBillingForm.discount_audience} onChange={(e) => setPlatformBillingForm((v) => ({ ...v, discount_audience: e.target.value as typeof v.discount_audience }))}>
                <option value="none">بدون خصم</option>
                <option value="new">التجار الجدد فقط</option>
                <option value="existing">التجار الموجودون حاليًا فقط</option>
                <option value="all">كل التجار</option>
              </select>
            </Field>
            <Button type="submit" className="w-full" disabled={savingPlatformBilling || platformBillingSettings.isFetching}>
              {savingPlatformBilling ? <Loader2 className="animate-spin" /> : <CreditCard />}
              حفظ إعدادات السعر والخصم
            </Button>
          </form>
          <PlatformPlansPanel />
          <div className="rounded-xl border p-3 text-sm">
            <p className="font-semibold">حالة اشتراك المنصة</p>
            <p className="mt-1 text-muted-foreground">{platformBillingSettings.data?.free_mode ? "المجانية الشاملة مفعّلة حاليًا؛ كل المميزات مفتوحة لكل التجار." : "نظام الاشتراكات يعمل وفق أسعار وخصومات المنصة."}</p>
          </div>
          <div className="space-y-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4">
            <div className="flex items-center gap-2 font-semibold text-destructive"><AlertTriangle className="size-5" /> المجانية الشاملة للمنصة</div>
            <p className="text-sm text-muted-foreground">عند التفعيل، كل التجار بما فيهم أصحاب الاشتراكات المنتهية يحصلون على كل المميزات بلا حد أقصى للعملاء، وتتوقف طلبات الدفع والتجديد. لا يتم حذف بيانات أو تعديل السجلات المالية، وتتجمد مدد الاشتراكات حتى إلغاء الوضع.</p>
            <Button type="button" variant="destructive" className="w-full" onClick={togglePlatformFreeMode} disabled={savingPlatformBilling}>
              {savingPlatformBilling ? <Loader2 className="animate-spin" /> : <AlertTriangle />}
              {platformBillingSettings.data?.free_mode ? "إلغاء وضع المجانية واستئناف الاشتراكات" : "إيقاف الاشتراك وجعل الموقع مجانيًا بالكامل"}
            </Button>
          </div>
        </>}
      </Section>}
      {activeSection === "platformWhatsapp" && platformOwner.data === true && <Section icon={MessageCircle} title="رابط الواتساب"><PlatformWhatsAppPanel /></Section>}
      {activeSection === "platformTemplates" && platformOwner.data === true && <Section icon={MessageSquare} title="القوالب"><PlatformTemplatesPanel /></Section>}
      {activeSection === "platformPayments" && platformOwner.data === true && <Section icon={CreditCard} title="طريقة دفع اشتراك المنصة">
        <p className="text-sm text-muted-foreground">اضبط وسيلة التحويل التي تظهر للتاجر عند تقديم طلب الاشتراك أو التجديد. يوجد إعداد واحد فقط؛ وعند الحفظ يتم تعطيل أي طرق قديمة إضافية دون حذفها.</p>
        {platformPaymentMethods.isLoading ? (
          <p className="text-sm text-muted-foreground">جارٍ تحميل بيانات طريقة الدفع...</p>
        ) : platformPaymentMethods.error ? (
          <div className="space-y-2 rounded-lg border border-destructive/30 p-3 text-sm text-destructive">
            <p>تعذر تحميل طريقة الدفع الحالية.</p>
            <Button type="button" variant="outline" onClick={() => void platformPaymentMethods.refetch()}>إعادة المحاولة</Button>
          </div>
        ) : (
          <form className="grid gap-3" onSubmit={savePlatformPaymentMethod}>
            <Field label="اسم طريقة الدفع" info="الاسم الذي سيظهر للتاجر كوسيلة دفع، مثل إنستا باي أو محفظة إلكترونية." hint="مثال: InstaPay أو فودافون كاش أو تحويل بنكي">
              <Input value={platformPaymentForm.name} onChange={(e) => setPlatformPaymentForm((v) => ({ ...v, name: e.target.value }))} placeholder="اسم طريقة الدفع" />
            </Field>
            <Field label="نوع التحويل" info="حدد نوع وسيلة الدفع حتى تظهر للتاجر التعليمات المناسبة.">
              <select
                className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                value={platformPaymentForm.method_type}
                onChange={(e) => setPlatformPaymentForm((v) => ({ ...v, method_type: e.target.value as "instapay" | "wallet" | "bank" }))}
              >
                <option value="instapay">إنستا باي</option>
                <option value="wallet">محفظة إلكترونية</option>
                <option value="bank">تحويل بنكي</option>
              </select>
            </Field>
            <Field label={platformPaymentForm.method_type === "bank" ? "رقم الحساب البنكي / IBAN" : "رقم الهاتف أو عنوان التحويل"}>
              <Input dir="ltr" className="text-start" value={platformPaymentForm.account_number} onChange={(e) => setPlatformPaymentForm((v) => ({ ...v, account_number: e.target.value }))} placeholder={platformPaymentForm.method_type === "bank" ? "رقم الحساب أو IBAN" : "رقم الهاتف أو عنوان التحويل"} />
            </Field>
            <Field label="تعليمات التحويل للتاجر" info="اكتب الخطوات أو البيانات التي يحتاج التاجر اتباعها لإتمام التحويل.">
              <Textarea rows={4} value={platformPaymentForm.instructions} onChange={(e) => setPlatformPaymentForm((v) => ({ ...v, instructions: e.target.value }))} placeholder="اكتب أي تعليمات تظهر أسفل بيانات التحويل..." />
            </Field>
            <label className="flex items-center justify-between gap-3 rounded-xl border p-3 text-sm">
              <span>إظهار طريقة الدفع للتجار</span>
              <input type="checkbox" checked={platformPaymentForm.is_active} onChange={(e) => setPlatformPaymentForm((v) => ({ ...v, is_active: e.target.checked }))} className="size-4 accent-primary" />
            </label>
            <Button type="submit" className="w-full" disabled={savingPlatformPayment || platformPaymentMethods.isFetching}>
              {savingPlatformPayment ? <Loader2 className="animate-spin" /> : <CreditCard />}
              حفظ طريقة الدفع
            </Button>
          </form>
        )}
      </Section>}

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
          <Field label="كلمة المرور الحالية" info="اكتب كلمة المرور المستخدمة حاليًا للتحقق من هويتك قبل التغيير.">
            <Input type="password" dir="ltr" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
          </Field>
          <Field label="كلمة المرور الجديدة" info="اكتب كلمة مرور جديدة لا تقل عن 8 أحرف.">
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
          <Field label="اسم النشاط" info="الاسم الذي يظهر في بيانات نشاطك والفواتير والرسائل المرسلة للعملاء.">
            <Input value={f.business_name} onChange={(e) => setF({ ...f, business_name: e.target.value })} />
          </Field>
          <Field label="رقم التواصل" info="رقم الهاتف الذي يستطيع العملاء استخدامه للتواصل مع نشاطك.">
            <Input dir="ltr" inputMode="tel" className="text-start" value={f.business_phone} onChange={(e) => setF({ ...f, business_phone: digitsOnly(e.target.value) })} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="أرقام / طرق الدفع" info="اكتب وسائل وأرقام التحويل الخاصة بنشاطك؛ ستظهر في طلبات الدفع والفواتير." hint="تظهر في رسائل طلب الدفع وعلى الفاتورة. مثال: فودافون كاش 010xxxxxxxx">
              <Input value={f.payment_numbers} onChange={(e) => setF({ ...f, payment_numbers: e.target.value })} />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="تذييل الفاتورة" info="عبارة قصيرة تظهر أسفل الفاتورة، مثل الشكر أو تعليمات إضافية للعميل.">
              <Input value={f.invoice_footer} onChange={(e) => setF({ ...f, invoice_footer: e.target.value })} />
            </Field>
          </div>
          {invoiceFeatureAccess ? (
            <label className="flex items-center justify-between gap-3 rounded-xl border p-3 sm:col-span-2">
              <span className="text-sm">
                <span className="flex items-center gap-1.5 font-medium">إصدار الفواتير تلقائيًا يوم 12 ويوم 28 <InfoHint text="عند التفعيل، ينشئ النظام فواتير العملاء تلقائيًا يومي 12 و28 من كل شهر دون الحاجة لفتح التطبيق." label="إصدار الفواتير تلقائيًا" /></span>
                <span className="block text-xs text-muted-foreground">ميزة متاحة أثناء الاشتراك المدفوع أو التجربة المجانية لمدة 5 أيام. تصدر الفواتير حتى مع إغلاق التطبيق، بدون تكرار، وتشمل المحجوزين.</span>
              </span>
              <Switch checked={f.auto_generate_invoices} onCheckedChange={(v) => setF({ ...f, auto_generate_invoices: v })} />
            </label>
          ) : (
            <div className="rounded-xl border border-dashed p-3 text-sm sm:col-span-2">
              <p className="font-semibold">إصدار الفواتير تلقائيًا يوم 12 ويوم 28</p>
              <p className="mt-1 text-xs text-muted-foreground">{invoiceFeatureCheckFailed ? "تعذر التحقق من صلاحية الاشتراك؛ الميزة متوقفة مؤقتًا حفاظًا على صلاحية الخطة." : "الميزة متاحة في الخطة المدفوعة، ومجانًا خلال فترة التجربة لمدة 5 أيام."}</p>
            </div>
          )}
        </div>
      </Section>}

      {activeSection === "whatsapp" && <WhatsAppSection f={f} setF={setF} />}
      {activeSection === "legal" && platformOwner.data === false && <MerchantLegalSection version={import.meta.env.VITE_APP_VERSION || "1.0.0"} />}
      {activeSection === "install" && !platformOwner.data && <InstallSection />}

      {activeSection === "templates" && <Section icon={MessageSquare} title="قوالب الرسائل">
        <p className="text-xs text-muted-foreground">
          بيانات العميل والباقة والسعر والرقم المشترك تُسحب تلقائيًا من الفاتورة والاشتراك، ورقم التحويل يُسحب من إعدادات التاجر نفسه. المتغيرات المستخدمة: {"{الاسم}"} {"{رقم_الاشتراك}"} {"{الباقة}"} {"{المبلغ}"} {"{أرقام_الدفع}"}، وفي رسالة الحجز: {"{رقم_الواتساب}"} {"{رقم_الاشتراك}"} {"{موعد_التفعيل}"} {"{موعد_الفاتورة}"}، وفي فاتورة الدفع: {"{رقم_العائلة}"} {"{تاريخ_الدفع}"}.
        </p>
        <Field label="نص طلب الدفع" info="الرسالة التي يرسلها النشاط للعميل لمطالبته بسداد قيمة الفاتورة.">
          <Textarea rows={18} value={f.payment_template || DEFAULT_PAYMENT_TEMPLATE} onChange={(e) => setF({ ...f, payment_template: e.target.value })} />
          <span className="block text-xs text-muted-foreground">يتم تخصيص اسم العميل ورقمه المشترك وباقته وسعره من بيانات الفاتورة، بينما رقم التحويل خاص بكل تاجر ويُقرأ من «بيانات النشاط وطرق الدفع».</span>
        </Field>
        <Field label="رسالة تأكيد الحجز" info="الرسالة التي تؤكد للعميل تسجيل الحجز وموعد التفعيل أو الفاتورة.">
          <Textarea rows={18} value={f.booking_template || DEFAULT_BOOKING_TEMPLATE} onChange={(e) => setF({ ...f, booking_template: e.target.value })} />
          <span className="block text-xs text-muted-foreground">يمكنك تعديل النص كما تريد، وستُملأ المتغيرات تلقائيًا من بيانات الحجز.</span>
        </Field>
        <Field label="رسالة تأكيد استلام المبلغ" info="الرسالة التي تصل للعميل بعد تسجيل استلام المبلغ وتأكيد الدفع.">
          <Textarea rows={16} value={f.paid_template || DEFAULT_PAID_TEMPLATE} onChange={(e) => setF({ ...f, paid_template: e.target.value })} />
          <span className="block text-xs text-muted-foreground">يمكنك تعديل النص كما تريد. تُملأ المتغيرات من بيانات العميل والفاتورة، ويُحذف سطر رقم العائلة تلقائيًا إذا لم يكن مسجلًا.</span>
        </Field>
      </Section>}

      {(activeSection === "business" || activeSection === "templates") && <Button size="lg" className="w-full" disabled={busy} onClick={() => run(() => saveSettings(f), "تم حفظ الإعدادات", ["settings"])}>
        {busy && <Loader2 className="animate-spin" />} حفظ الإعدادات
      </Button>}


      {activeSection === "backup" && platformOwner.data === true && <Section icon={FileText} title="النسخ الاحتياطي">
        <div className="space-y-2 rounded-xl border p-3">
          <p className="font-semibold">نسخة كاملة من الموقع</p>
          <p className="text-sm text-muted-foreground">ملف واحد فيه كل جداول الشغل (الأنشطة، العملاء، الخطوط، الفواتير، الإشعارات، الإعدادات، القوالب) وقائمة حسابات التجار (الإيميل والرقم والنشاط). من غير أي باسورد أو مفاتيح أو توكنات.</p>
          <Button className="w-full" onClick={() => void downloadFullBackup()} disabled={fullBackupBusy}>
            {fullBackupBusy ? <Loader2 className="animate-spin" /> : <Download />} نزّل نسخة
          </Button>
          <p className="text-xs text-muted-foreground">
            {backupStatus.data?.stored
              ? "آخر نسخة اتنزّلت: " + new Date(backupStatus.data.last_date ?? "").toLocaleString("ar-EG") + " · الحجم " + (Math.round(Number(backupStatus.data.last_size_bytes ?? 0) / 1024 / 102.4) / 10) + " ميجا · " + (backupStatus.data.last_rows ?? 0) + " صف"
              : "لسه مفيش نسخة اتنزّلت من هنا."}
          </p>
        </div>
        <PlatformRestorePanel />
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
          <input id="backup-import-file" type="file" accept=".json,.csv,application/json,text/csv" disabled={importing} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void onFile(file); }} className="flex h-11 w-full rounded-xl border border-input bg-card px-3 py-1 text-base shadow-sm file:me-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1 file:text-sm file:font-medium file:text-foreground md:text-sm" />
          {importError && <p role="alert" className="text-sm text-destructive">{importError}</p>}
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
                .filter(([k, v]) => ["packages", "family_lines", "customers", "subscriptions", "invoices"].includes(k) && Array.isArray(v) && v.length > 0)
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

/**
 * The last message that reached WhatsApp, read-only. It answers the question a
 * merchant asks first when the bot seems quiet: did anything even arrive, and
 * what happened to it.
 */
function LastWhatsappMessageCard() {
  const getLast = useServerFn(whatsappAiLastMessage);
  const last = useQuery({ queryKey: ["wa-ai-last-message"], queryFn: () => getLast(), staleTime: 30_000, retry: false });
  const view = last.data?.message ?? null;
  const when = view?.at
    ? new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", dateStyle: "medium", timeStyle: "short" }).format(new Date(view.at))
    : "";
  return (
    <div className="rounded-xl border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          آخر رسالة وصلت على واتساب
          <InfoHint text="آخر رسالة وصلت على الرقم المرتبط: مين بعتها، ووقتها، ونصها، وهل البوت رد عليها. للعرض فقط." label="آخر رسالة وصلت على واتساب" />
        </span>
        {view ? <Pill tone={view.answered ? "success" : "warning"}>{view.answered ? "ردّ عليها البوت" : "لم يردّ عليها البوت"}</Pill> : null}
      </div>
      {last.isLoading ? (
        <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3 animate-spin" /> بنقرأ آخر رسالة...
        </p>
      ) : last.data && !last.data.ok ? (
        <p className="mt-2 text-xs text-muted-foreground">{last.data.error || "تعذر قراءة آخر رسالة."}</p>
      ) : !view ? (
        <p className="mt-2 text-sm text-muted-foreground">لسه ما وصلتش رسالة على واتساب.</p>
      ) : (
        <div className="mt-2 space-y-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span dir="ltr" className="font-medium text-foreground">{view.from || "رقم واتساب"}</span>
            <span>{when}</span>
          </div>
          <p className="whitespace-pre-wrap break-words text-sm">{view.body || "رسالة بدون نص"}</p>
          <p className="text-xs text-muted-foreground">{view.note}</p>
        </div>
      )}
    </div>
  );
}

function WhatsAppSection<T extends WaForm>({ f, setF }: { f: T; setF: (v: T) => void }) {
  const getStatus = useServerFn(whatsappStatus);
  const connectWhatsapp = useServerFn(whatsappConnect);
  const disconnectWhatsapp = useServerFn(whatsappDisconnect);
  const getConnections = useServerFn(listWhatsappConnections);
  const assignConnection = useServerFn(assignWhatsappConnection);
  const queryClient = useQueryClient();
  const [qrImage, setQrImage] = useState("");
  const [connectionBusy, setConnectionBusy] = useState(false);
  const [savingSetting, setSavingSetting] = useState<string | null>(null);
  const [savingTestNumber, setSavingTestNumber] = useState(false);
  const getAiStatus = useServerFn(whatsappAiStatus);
  const setAiEnabled = useServerFn(setWhatsappAiEnabled);
  const [aiBusy, setAiBusy] = useState(false);
  const aiStatus = useQuery({ queryKey: ["wa-ai-status"], queryFn: () => getAiStatus(), staleTime: 30_000, retry: false });
  const status = useQuery({ queryKey: ["wa-status"], queryFn: () => getStatus(), staleTime: 60_000, retry: false });
  const connections = useQuery({ queryKey: ["wa-account-connections"], queryFn: () => getConnections(), staleTime: 60_000, retry: false });
  const wa = useWhatsApp();
  const st = status.data;
  const toggle = (k: Exclude<keyof WaForm, "whatsapp_test_number">, label: string, hint: string) => (
    <label className="flex items-center justify-between gap-3 rounded-xl border p-3">
      <span className="text-sm">
        <span className="flex items-center gap-1.5 font-medium">{label} <InfoHint text={hint} label={label} /></span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      <Switch
        checked={f[k] as boolean}
        disabled={savingSetting === k}
        onCheckedChange={async (v) => {
          const previous = f[k];
          setF({ ...f, [k]: v });
          setSavingSetting(k);
          try {
            await saveSettings({ [k]: v } as Parameters<typeof saveSettings>[0]);
            await refreshData(queryClient, ["settings"]);
            toast.success("تم حفظ الإعداد تلقائيًا");
          } catch (error) {
            setF({ ...f, [k]: previous });
            toast.error(arabicError(error));
          } finally {
            setSavingSetting(null);
          }
        }}
      />
    </label>
  );

  async function saveTestNumber() {
    if (savingTestNumber) return;
    setSavingTestNumber(true);
    try {
      await saveSettings({ whatsapp_test_number: f.whatsapp_test_number.trim() });
      await refreshData(queryClient, ["settings"]);
      toast.success("تم حفظ رقم الاختبار");
    } catch (error) {
      toast.error(arabicError(error));
    } finally {
      setSavingTestNumber(false);
    }
  }

  return (
    <Section icon={MessageCircle} title="ربط واتساب نت لايت">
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
          {!st?.connected && <Button size="sm" onClick={async () => {
            if (connectionBusy) return;
            setConnectionBusy(true);
            try {
              const result = await connectWhatsapp();
              setQrImage(result.qr);
              toast.success("تم تجهيز رمز QR؛ امسحه من واتساب على هاتف التاجر");
              await status.refetch();
            } catch (error) {
              toast.error(arabicError(error));
            } finally {
              setConnectionBusy(false);
            }
          }} disabled={connectionBusy || status.isLoading}>
            {connectionBusy ? <Loader2 className="animate-spin" /> : <Smartphone />} {st?.hasSession ? "عرض / تحديث رمز QR" : "ابدأ ربط واتساب واعرض الرمز"}
          </Button>}
          {st?.connected && <Button size="sm" variant="destructive" onClick={async () => {
            if (connectionBusy) return;
            setConnectionBusy(true);
            try {
              const result = await disconnectWhatsapp();
              setQrImage("");
              queryClient.setQueryData(["wa-status"], (current: typeof status.data) => current
                ? { ...current, connected: false, hasSession: !result?.unlinkedOnly, needsSetup: !!result?.unlinkedOnly, state: "disconnected", phone: "", name: "", error: "تم فصل واتساب" }
                : current);
              toast.success(result?.unlinkedOnly
                ? "تم إلغاء استخدام الاتصال من هذا القسم فقط، وسيظل متاحًا للقسم الآخر."
                : "تم فصل رقم واتساب الخاص بالنشاط");
              await connections.refetch();
            } catch (error) {
              toast.error(arabicError(error));
            } finally {
              setConnectionBusy(false);
            }
          }} disabled={connectionBusy}><LogOut /> فصل واتساب</Button>}
        </div>
      </div>
      {!!qrImage && !st?.connected && (
        <div className="flex flex-col items-center gap-3 rounded-xl border p-4 text-center">
          <p className="text-sm font-semibold">رمز QR — امسحه من واتساب على موبايلك</p>
          <img src={qrImage} alt="رمز QR لربط واتساب" className="h-64 w-64 rounded-lg object-contain" />
          <Button size="sm" variant="outline" onClick={async () => {
            setConnectionBusy(true);
            try {
              const result = await connectWhatsapp();
              setQrImage(result.qr);

            } catch (error) { toast.error(arabicError(error)); }
            finally { setConnectionBusy(false); }
          }} disabled={connectionBusy}><RefreshCw /> تحديث رمز QR</Button>
        </div>
      )}
      {connections.data && connections.data.filter((connection: any) => connection.connection_status === "connected" && !connection.assignedToCurrent).length > 0 && (
        <div className="space-y-2 rounded-xl border border-primary/20 bg-primary/5 p-3">
          <p className="text-sm font-semibold">استخدام اتصال واتساب من قسم آخر</p>
          <p className="text-xs text-muted-foreground">تقدر تستخدم نفس رقم واتساب في القسمين، أو تسيب لكل قسم رقم مستقل. مشاركة الاتصال لا تنقل بيانات العملاء بين القسمين.</p>
          {connections.data.filter((connection: any) => connection.connection_status === "connected" && !connection.assignedToCurrent).map((connection: any) => (
            <div key={connection.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-background p-2">
              <span className="text-sm" dir="ltr">+{connection.connected_phone || "رقم متصل"}</span>
              <Button size="sm" variant="outline" disabled={connectionBusy || connections.isFetching} onClick={async () => {
                setConnectionBusy(true);
                try {
                  await assignConnection({ data: { connectionId: connection.id } });
                  await Promise.all([status.refetch(), connections.refetch()]);
                  setQrImage("");
                  toast.success("تم استخدام اتصال واتساب نفسه في هذا القسم");
                } catch (error) {
                  toast.error(arabicError(error));
                } finally {
                  setConnectionBusy(false);
                }
              }}>استخدام هذا الاتصال</Button>
            </div>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        اربط رقم واتساب الخاص بنشاطك من خلال نت لايت. سيظهر رمز الربط داخل الموقع، واتبع التعليمات لإكمال الاتصال.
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
      <label className="flex items-center justify-between gap-3 rounded-xl border p-3">
        <span className="text-sm">
          <span className="flex items-center gap-1.5 font-medium">الرد التلقائي بالذكاء الاصطناعي <InfoHint text="يرد على رسائل العملاء على واتساب بدلًا منك. لو رديت على عميل بنفسك من الموبايل، البوت يسكت معاه لوحده ويرجع بعد ٣٠ دقيقة من سكوتك." label="الرد التلقائي بالذكاء الاصطناعي" /></span>
          <span className="block text-xs text-muted-foreground">مفتاح واحد بس: شغّله فيرد على العملاء، وقفله فيسكت. مش بيرد على الجروبات ولا على البث.</span>
        </span>
        <Switch
          checked={aiStatus.data?.enabled === true}
          disabled={aiBusy || aiStatus.isLoading}
          onCheckedChange={async (value) => {
            setAiBusy(true);
            try {
              // This app's server functions take their payload under `data`.
              // Passing the bare object left the handler with no input, so the
              // switch answered with a failure and never reached the database.
              const result = await setAiEnabled({ data: { enabled: value } });
              queryClient.setQueryData(["wa-ai-status"], { ok: true, enabled: result.enabled, error: "" });
              if (!result.ok) toast.error(result.error || "تعذر حفظ إعداد الرد التلقائي");
              else toast.success(result.enabled ? "تم تشغيل الرد التلقائي" : "تم إيقاف الرد التلقائي");
            } catch (error) {
              toast.error(arabicError(error));
            } finally {
              setAiBusy(false);
            }
          }}
        />
      </label>
      {toggle("whatsapp_direct", "إرسال الرسائل مباشرة من التطبيق", "زر «إرسال طلب دفع» و«رسالة الحجز» يرسلان مباشرة من خلال نت لايت بدل فتح واتساب.")}
      {toggle("whatsapp_auto_booking", "إرسال رسالة الحجز تلقائيًا", "عند تسجيل حجز جديد تُرسل رسالة الحجز للعميل مباشرة.")}
      {toggle("whatsapp_auto_paid", "إرسال تأكيد استلام المبلغ تلقائيًا", "يكون مفعّلًا افتراضيًا في نافذة تأكيد الدفع، ويمكن إلغاؤه لكل فاتورة.")}
      <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
        <Field label="رقم لاستقبال رسائل الاختبار" info="رقم تجريبي ترسل إليه رسالة للتأكد من أن اتصال واتساب والإرسال يعملان.">
          <Input inputMode="tel" dir="ltr" className="text-start" placeholder="01xxxxxxxxx" value={f.whatsapp_test_number} onChange={(e) => setF({ ...f, whatsapp_test_number: digitsOnly(e.target.value) })} />
        </Field>
        <Button
          variant="outline"
          disabled={wa.sending}
          onClick={() => {
            if (!f.whatsapp_test_number.trim()) return void toast.error("اكتب رقم الاختبار أولًا");
            void wa.sendMessage(
              { phone: f.whatsapp_test_number, text: "رسالة اختبار من تطبيق Net Lite – نت لايت ✅", kind: "test" },
              { forceDirect: true },
            );
          }}
        >
          {wa.sending ? <Loader2 className="animate-spin" /> : <Send />} إرسال رسالة اختبار
        </Button>
      </div>
      <div className="flex justify-end">
        <Button type="button" variant="outline" onClick={() => void saveTestNumber()} disabled={savingTestNumber}>
          {savingTestNumber ? <Loader2 className="animate-spin" /> : null} حفظ رقم الاختبار
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">تُحفظ إعدادات واتساب تلقائيًا عند تغييرها، ورقم الاختبار يُحفظ من الزر المجاور له.</p>
      <LastWhatsappMessageCard />
    </Section>
  );
}


function decodeApplicationServerKey(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function PushNotificationsPanel({ userId, isPlatformOwner }: { userId: string; isPlatformOwner: boolean }) {
  const getPublicKey = useServerFn(getPushPublicKey);
  const getDeviceState = useServerFn(getPushSubscriptionState);
  const saveSubscription = useServerFn(savePushSubscription);
  const setSubscriptionEnabled = useServerFn(setPushSubscriptionEnabled);
  const getPreferences = useServerFn(getNotificationPreferences);
  const setPreference = useServerFn(setNotificationPreference);
  const getAppEnabled = useServerFn(getAppNotificationsEnabled);
  const setAppEnabled = useServerFn(setAppNotificationsEnabled);
  const appEnabled = useQuery({
    queryKey: ["app-notifications-enabled", userId, isPlatformOwner ? "owner" : "merchant"],
    queryFn: () => getAppEnabled(),
    enabled: !isPlatformOwner,
    staleTime: 60_000,
    retry: false,
  });
  const sendTest = useServerFn(sendPushTestNotification);
  const qc = useQueryClient();
  const [endpoint, setEndpoint] = useState("");
  const [supported, setSupported] = useState(true);
  const [iosNeedsInstall, setIosNeedsInstall] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");
  const [busy, setBusy] = useState(false);
  const [showDeniedHelp, setShowDeniedHelp] = useState(false);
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
    staleTime: 30_000,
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
        .limit(1);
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
    setIosNeedsInstall(
      /iphone|ipad|ipod/i.test(navigator.userAgent)
      && !window.matchMedia("(display-mode: standalone)").matches
      && !(navigator as Navigator & { standalone?: boolean }).standalone,
    );

    let active = true;
    let syncing = false;
    const readLivePermission = async () => {
      const livePermission = Notification.permission;
      setPermission(livePermission);
      if (livePermission !== "granted" || syncing) return;

      syncing = true;
      try {
        await navigator.serviceWorker.register("/sw.js", { scope: "/" });
        await navigator.serviceWorker.ready;
        const readyRegistration = await navigator.serviceWorker.ready;
        let subscription = await readyRegistration.pushManager.getSubscription();
        if (!subscription) {
          if (!publicKey.data) return;
          subscription = await readyRegistration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: decodeApplicationServerKey(publicKey.data) as BufferSource,
          });
        }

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
        if (!active) return;
        setEndpoint(json.endpoint);
        await qc.invalidateQueries({
          queryKey: ["push-device-state", userId, isPlatformOwner ? "owner" : "merchant", json.endpoint],
        });
      } catch {
        // A transient registration or network failure should not replace the
        // live browser permission with a misleading unsupported state.
      } finally {
        syncing = false;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") void readLivePermission();
    };
    const handleFocus = () => void readLivePermission();
    const handlePageShow = () => void readLivePermission();

    setPermission(Notification.permission);
    void readLivePermission();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleFocus);
    window.addEventListener("pageshow", handlePageShow);

    return () => {
      active = false;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, [publicKey.data, saveSubscription, qc, userId, isPlatformOwner]);

  const enabled = permission === "granted" && device.data?.enabled === true;
  const registered = permission === "granted" && device.data?.registered === true;
  type PreferenceCategory =
    | "subscription_status" | "subscription_reminder" | "whatsapp_status" | "scheduled_invoice_batch"
    | "invoice_created"
    | "merchant_application" | "subscription_request" | "capacity_request"
    | "problem_report" | "problem_report_update" | "payment_proof" | "family_discount_expiry" | "we_secondary_coupon_expiry";
  const preferenceOptions: Array<[PreferenceCategory, string]> = isPlatformOwner ? [
    ["merchant_application", "طلبات انضمام التجار"],
    ["subscription_request", "طلبات الاشتراك والتجديد"],
    ["capacity_request", "طلبات زيادة السعة"],
    ["problem_report", "بلاغات المشكلات"],
    ["payment_proof", "إثباتات الدفع"],
  ] : [
    ["subscription_status", "حالة الاشتراك"],
    ["subscription_reminder", "تذكير قبل انتهاء الاشتراك (7 أيام، ويوم واحد، ويوم الانتهاء)"],
    ["whatsapp_status", "تعذر إرسال رسالة واتساب"],
    ["scheduled_invoice_batch", "نزول فواتير العملاء في الموعد المحدد في الإعدادات"],
    ["invoice_created", "إصدار فاتورة جديدة (داخل التطبيق)"],
    ["problem_report_update", "تحديثات بلاغات الدعم الفني"],
    ["family_discount_expiry", "تنبيه يومي قبل انتهاء خصم الخط العائلي (آخر 5 أيام ويوم الانتهاء)"],
    ["we_secondary_coupon_expiry", "تنبيه يومي قبل موعد استلام القسيمة الثانوية في WE (آخر 5 أيام ويوم الموعد)"],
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
      if (Notification.permission === "denied") {
        setPermission("denied");
        setShowDeniedHelp(true);
        return;
      }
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

      let subscription = existingSubscription;
      if (!subscription) {
        try {
          subscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: decodeApplicationServerKey(publicKey.data) as BufferSource,
          });
        } catch (error) {
          if ((error as { name?: string } | null)?.name === "NotAllowedError") {
            throw new Error("المتصفح لم يسمح بتفعيل الإشعارات على هذا الجهاز. اسمح بالإشعارات لهذا الموقع من إعدادات Chrome ثم حاول مرة أخرى.");
          }
          throw error;
        }
      }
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
      {!isPlatformOwner && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
          <div className="min-w-0">
            <p className="font-semibold">إشعارات التطبيق</p>
            <p className="text-xs text-muted-foreground">
              {appEnabled.isLoading
                ? "جارٍ تحميل الإعداد..."
                : appEnabled.error
                  ? "تعذر تحميل إعداد الإشعارات."
                  : appEnabled.data === false
                    ? "متوقفة: لن يرسل الخادم أي إشعار لهذا النشاط."
                    : "مفعّلة: يستقبل النشاط إشعاراته حسب الأنواع أدناه."}
            </p>
          </div>
          <Switch
            checked={appEnabled.data !== false}
            disabled={appEnabled.isLoading || appEnabled.isFetching}
            onCheckedChange={async (next) => {
              try {
                await setAppEnabled({ data: { enabled: next } });
                await qc.invalidateQueries({ queryKey: ["app-notifications-enabled", userId, isPlatformOwner ? "owner" : "merchant"] });
                toast.success(next ? "تم تفعيل إشعارات التطبيق" : "تم إيقاف إشعارات التطبيق");
              } catch (error) {
                toast.error(arabicError(error));
              }
            }}
          />
        </div>
      )}
      <p className="text-sm text-muted-foreground">
        استقبل تنبيهات Net Lite حتى بعد إغلاق الموقع أو تسجيل الخروج، طالما الجهاز متصل بالإنترنت وإذن الإشعارات مسموح.
      </p>
      {!supported ? (
        <p className="rounded-lg bg-muted p-3 text-sm">المتصفح الحالي لا يدعم إشعارات الويب. جرّب Chrome على أندرويد أو ثبّت التطبيق على الشاشة الرئيسية في الآيفون.</p>
      ) : iosNeedsInstall ? (
        <p className="rounded-lg bg-muted p-3 text-sm">على الآيفون: افتح الموقع من Safari، اختر «إضافة إلى الشاشة الرئيسية»، ثم افتح التطبيق المثبّت لتفعيل الإشعارات.</p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
          <div>
            <p className="font-semibold">{enabled ? "الإشعارات مفعّلة على هذا الجهاز" : registered ? "الإشعارات متوقفة على هذا الجهاز" : "الإشعارات غير مفعّلة"}</p>
            <p className="text-xs text-muted-foreground">
              {permission === "denied" ? "اضغط الزر لعرض خطوات السماح من Chrome لهذا الموقع." : publicKey.isLoading ? "جارٍ تجهيز إعدادات الإشعارات..." : publicKey.data ? "يمكنك تشغيلها أو إيقافها من هنا." : "الإعدادات العامة للإشعارات لم تكتمل على الخادم بعد."}
            </p>
          </div>
          <Button type="button" onClick={() => void togglePush()} disabled={busy || publicKey.isLoading || (permission !== "denied" && !publicKey.data && !registered)}>
            {busy ? <Loader2 className="animate-spin" /> : <Bell />}
            {enabled ? "إيقاف على هذا الجهاز" : registered ? "تشغيل الإشعارات" : "تفعيل الإشعارات"}
          </Button>
        </div>
      )}
      {permission === "denied" && showDeniedHelp && (
        <div className="rounded-lg bg-muted p-3 text-sm">
          <p>إذن الإشعارات مرفوض من Chrome لهذا الموقع، وليس من إعدادات الموبايل: السماح في إعدادات أندرويد لا يغيّر إذن الموقع نفسه، وChrome لا يسأل مرة ثانية بعد الرفض.</p>
          <ol className="mt-2 list-decimal space-y-1 ps-5">
            <li>افتح الموقع في Chrome.</li>
            <li>اضغط رمز القفل بجانب العنوان.</li>
            <li>اختر «الصلاحيات» ثم «الإشعارات» ثم «سماح».</li>
            <li>ارجع لهذه الصفحة، وسيتغيّر الزر إلى «تفعيل الإشعارات»، اضغطه لتفعيلها.</li>
          </ol>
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
                <span className="min-w-0">
                  <span className="block">{label}</span>
                  {category === "family_discount_expiry" && <span className="mt-0.5 block text-xs text-muted-foreground">إشعار يومي على موبايلك خلال آخر خمسة أيام قبل انتهاء خصم الخط العائلي، ويوم الانتهاء.</span>}
                </span>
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
                whatsapp_status: "حالة واتساب",
                merchant_application: "طلب الانضمام",
                subscription_request: "طلب اشتراك أو تجديد",
                capacity_request: "طلب زيادة السعة",
                problem_report: "بلاغ دعم",
                problem_report_update: "تحديث بلاغ الدعم",
                payment_proof: "إثبات دفع",
                platform_announcement: "إعلان المنصة",
                scheduled_invoice_batch: "نزول فواتير العملاء",
                family_discount_expiry: "تذكير انتهاء خصم الخط العائلي",
                we_secondary_coupon_expiry: "موعد استلام القسيمة الثانوية",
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
    type InstallWindow = Window & { __netLiteInstallPrompt?: InstallPrompt };
    const installWindow = window as InstallWindow;
    setInstalled(
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
    );
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent));
    const syncPrompt = () => setPrompt(installWindow.__netLiteInstallPrompt ?? null);
    const onInstalled = () => {
      setInstalled(true);
      delete installWindow.__netLiteInstallPrompt;
    };
    syncPrompt();
    window.addEventListener("netlite:installprompt", syncPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("netlite:installprompt", syncPrompt);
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
            const installWindow = window as Window & { __netLiteInstallPrompt?: InstallPrompt };
            const currentPrompt = prompt;
            try {
              await currentPrompt.prompt();
              const choice = await currentPrompt.userChoice;
              if (choice.outcome === "accepted") setInstalled(true);
            } finally {
              delete installWindow.__netLiteInstallPrompt;
              setPrompt(null);
            }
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
