import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import {
  Activity, ArrowRight, Archive, ArchiveRestore, Building2, CalendarDays, Clock3, CreditCard,
  History, Mail, MessageSquare, Phone, Trash2, Users,
} from "lucide-react";
import { toast } from "sonner";
import { Card, ErrorBox, Loading, Pill } from "@/components/app/common";
import { SectionSwitcherBar } from "@/components/app/section-switcher-bar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { supabase } from "@/integrations/supabase/client";
import {
  getPlatformMerchantOperationalDetails,
  getPlatformMerchantSections,
  preparePlatformMerchantSectionDeletion,
  sendPlatformMerchantMessage,
  setPlatformMerchantSectionsStatus,
} from "@/lib/platform-merchant.functions";
import { cn } from "@/lib/utils";
import {
  connectionStateLabel,
  renewalDaysLabel,
  sectionCustomerLabel,
  sectionSubscriptionLabel,
  sectionBrandLabel,
  sectionScopeLabel,
  type SectionActionScope,
} from "@/lib/section-switcher";
import { formatDate, formatDateTime } from "@/lib/rules";

export const Route = createFileRoute("/_authenticated/platform/tenants/$tenantId")({
  // This route inherits the platform-owner check from the authenticated parent route.
  head: () => ({ meta: [{ title: "ملف التاجر | إدارة المنصة" }] }),
  component: PlatformMerchantProfile,
});

const date = (value?: string | null) => value ? formatDate(value) : "—";
const dateTime = (value?: string | null) => value ? formatDateTime(value) : "—";
const money = (value?: number | string | null) =>
  value == null ? "—" : Number(value).toLocaleString("ar-EG-u-nu-latn", { style: "currency", currency: "EGP", maximumFractionDigits: 2 });
const num = (value: number) => value.toLocaleString("ar-EG-u-nu-latn");
const STATUS_LABELS: Record<string, string> = {
  active: "نشط",
  free: "مجاني",
  trial: "تجريبي",
  pending: "قيد المراجعة",
  approved: "مقبول",
  rejected: "مرفوض",
  expired: "منتهي",
  suspended: "موقوف",
  paid: "مدفوع",
  read: "مقروء",
};
const REQUEST_LABELS: Record<string, string> = {
  new_subscription: "اشتراك جديد",
  renewal: "تجديد اشتراك",
  increase_capacity: "زيادة سعة العملاء",
};
const SECTION_LABELS: Record<string, string> = {
  "/dashboard": "الرئيسية",
  "/customers": "العملاء",
  "/groups": "خطوط العائلة",
  "/bookings": "الحجوزات والتفعيل",
  "/renewals": "التجديدات",
  "/debts": "المديونيات",
  "/archive": "الأرشيف",
  "/packages": "الباقات والأسعار",
  "/search": "البحث المتقدم",
  "/settings": "الإعدادات",
  "/subscription": "اشتراك المنصة",
  "/assistant": "المساعد الذكي",
  "/other": "قسم آخر",
};
const statusLabel = (value?: string | null) => STATUS_LABELS[value ?? ""] ?? value ?? "غير محدد";
const requestLabel = (value?: string | null) => REQUEST_LABELS[value ?? ""] ?? value ?? "طلب اشتراك";
const sectionPathLabel = (path?: string | null) => (path ? SECTION_LABELS[path] ?? path : null);

function Metric({ label, value, icon: Icon }: { label: string; value: string | number; icon: typeof Users }) {
  return (
    <Card className="flex min-h-24 items-center justify-between gap-3 p-4">
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{label}</p>
        <strong className="mt-1 block text-2xl tabular-nums">{value}</strong>
      </div>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <Icon className="size-5" />
      </span>
    </Card>
  );
}

function PlatformMerchantProfile() {
  const { tenantId } = Route.useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const sectionsFn = useServerFn(getPlatformMerchantSections);
  const operationalFn = useServerFn(getPlatformMerchantOperationalDetails);
  const messageFn = useServerFn(sendPlatformMerchantMessage);
  const sectionsStatusFn = useServerFn(setPlatformMerchantSectionsStatus);
  const deletionPlanFn = useServerFn(preparePlatformMerchantSectionDeletion);

  const [selectedSectionId, setSelectedSectionId] = useState(tenantId);
  const [suspendOpen, setSuspendOpen] = useState(false);
  const [suspendScope, setSuspendScope] = useState<SectionActionScope>("both");
  const [suspendReason, setSuspendReason] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteScope, setDeleteScope] = useState<SectionActionScope>("both");
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [pendingDeleteIds, setPendingDeleteIds] = useState<string[]>([]);
  const [message, setMessage] = useState("");

  const merchantQuery = useQuery({
    queryKey: ["platform-merchant-sections", tenantId],
    queryFn: () => sectionsFn({ data: { tenantId } }),
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });

  const sections = merchantQuery.data?.sections ?? [];
  const merchant = merchantQuery.data?.merchant ?? null;
  const activeSection = sections.find((section) => section.tenantId === selectedSectionId) ?? sections[0] ?? null;
  const activeSectionId = activeSection?.tenantId ?? tenantId;
  const allSuspended = sections.length > 0 && sections.every((section) => section.status === "suspended");

  const operational = useQuery({
    queryKey: ["platform-merchant-profile-operational", activeSectionId],
    queryFn: () => operationalFn({ data: { tenantId: activeSectionId } }),
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
    enabled: !!activeSection,
  });

  const billingSettings = useQuery({
    queryKey: ["platform-billing-settings-owner-profile"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("platform_billing_settings")
        .select("free_mode").eq("id", true).single();
      if (error) throw error;
      return data as { free_mode: boolean };
    },
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });

  const sendMessage = useMutation({
    mutationFn: (body: string) => messageFn({ data: { tenantId: activeSectionId, message: body } }),
    onSuccess: async () => {
      setMessage("");
      await queryClient.invalidateQueries({ queryKey: ["platform-merchant-profile-operational", activeSectionId] });
    },
  });

  const changeStatus = useMutation({
    mutationFn: (input: { scope: SectionActionScope; status: "active" | "suspended"; reason?: string }) =>
      sectionsStatusFn({ data: { tenantId, ...input } }),
    onSuccess: async (result) => {
      setSuspendOpen(false);
      setSuspendReason("");
      await Promise.all([
        merchantQuery.refetch(),
        queryClient.invalidateQueries({ queryKey: ["platform-merchant-profile-operational"] }),
        queryClient.invalidateQueries({ queryKey: ["platform-tenants-directory"] }),
      ]);
      const count = result.updated.length;
      toast.success(
        result.status === "suspended"
          ? `تم إيقاف ${num(count)} قسم ومنع الدخول إليه.`
          : `تمت إعادة تفعيل ${num(count)} قسم.`,
      );
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر تغيير حالة الأقسام."),
  });

  async function deleteSections(targetIds: string[]) {
    if (!targetIds.length) return;
    setDeleteBusy(true);
    const stillPending: string[] = [];
    try {
      for (const targetId of targetIds) {
        const { data: result, error } = await supabase.functions.invoke("delete-tenant-account", {
          body: { confirmation: "DELETE", targetTenantId: targetId, reason: deleteReason.trim() },
        });
        if (error) throw error;
        if (result?.success) continue;
        if (result?.pending) {
          stillPending.push(targetId);
          continue;
        }
        throw new Error(result?.error ?? "لم يصل تأكيد اكتمال الحذف.");
      }

      if (stillPending.length) {
        setPendingDeleteIds(stillPending);
        toast.warning("لم يكتمل حذف بعض الأقسام بعد. اضغط «متابعة الحذف» لإكمال نفس العملية.");
        return;
      }

      setDeleteOpen(false);
      setPendingDeleteIds([]);
      setDeleteConfirmText("");
      setDeleteReason("");
      toast.success("اكتمل حذف الأقسام المحددة.");
      await queryClient.invalidateQueries({ queryKey: ["platform-tenants-directory"] });
      const remaining = sections.filter((section) => !targetIds.includes(section.tenantId));
      if (!remaining.length) {
        await navigate({ to: "/platform/tenants", replace: true });
        return;
      }
      await merchantQuery.refetch();
      setSelectedSectionId(remaining[0].tenantId);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تنفيذ الحذف.");
    } finally {
      setDeleteBusy(false);
    }
  }

  async function confirmDeletion() {
    const plan = await deletionPlanFn({ data: { tenantId, scope: deleteScope } });
    await deleteSections(plan.targets.map((target) => target.tenantId));
  }

  if (merchantQuery.isLoading) return <Loading label="جارٍ تحميل حساب التاجر وأقسامه..." />;
  if (merchantQuery.error) return <ErrorBox error={merchantQuery.error} onRetry={() => void merchantQuery.refetch()} />;
  if (!merchant || !activeSection) return <ErrorBox error={new Error("لا توجد أقسام لهذا الحساب.")} onRetry={() => void merchantQuery.refetch()} />;
  if (operational.isLoading) return <Loading label="جارٍ تحميل بيانات القسم..." />;
  if (operational.error) return <ErrorBox error={operational.error} onRetry={() => void operational.refetch()} />;
  if (!operational.data) return <Loading label="جارٍ تحميل بيانات القسم..." />;

  const data = operational.data;
  const subscription = data.subscription;
  const trialActive = subscription?.status === "free" && !!subscription?.trial_ends_at && new Date(subscription.trial_ends_at).getTime() > Date.now();
  const globalFreeMode = billingSettings.data?.free_mode === true;
  const subscriptionState = globalFreeMode ? "الموقع مجاني حاليًا" : trialActive ? "تجربة مجانية" : statusLabel(subscription?.status);
  const usedCapacity = data.customerCount;
  const trialExpired = subscription?.status === "free" && !!subscription?.trial_ends_at && new Date(subscription.trial_ends_at).getTime() <= Date.now();
  const maxCapacity = globalFreeMode ? 0 : trialExpired ? 10 : subscription?.customer_limit ?? 0;
  const whatsappStatus = data.whatsappConnectionStatus;
  const whatsappStatusLabel = !whatsappStatus
    ? "غير مربوط"
    : whatsappStatus === "connected"
      ? "متصل"
      : whatsappStatus === "disconnected"
        ? "غير متصل"
        : whatsappStatus === "qr_pending"
          ? "في انتظار الربط"
          : whatsappStatus === "created"
            ? "لم يكتمل الربط"
            : whatsappStatus === "failed"
              ? "فشل الاتصال"
              : "حالة غير معروفة";
  const whatsappStatusTone = whatsappStatus === "connected"
    ? "success"
    : whatsappStatus === "failed"
      ? "destructive"
      : whatsappStatus === "qr_pending"
        ? "warning"
        : "muted";
  const activeBrand = activeSection.brand;
  const activeConnection = connectionStateLabel({ online: activeSection.online, lastSeenAt: activeSection.lastSeenAt });
  const activeSectionPath = activeSection.online ? sectionPathLabel(activeSection.currentPath) : null;
  const deletingBoth = deleteScope === "both";

  return (
    <main className="space-y-4 p-3 sm:p-4" dir="rtl">
      <Link to="/platform/tenants" className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        <ArrowRight className="size-3" /> العودة لإدارة التجار
      </Link>

      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Building2 className="size-6" /></span>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold">{merchant.accountName}</h1>
              <p className="truncate text-xs text-muted-foreground" dir="ltr">{merchant.email ?? "لا يوجد بريد مسجل"}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={merchant.online ? "success" : "muted"}>{merchant.online ? "متصل الآن" : "غير متصل"}</Pill>
            <Button
              size="sm"
              variant={allSuspended ? "default" : "outline"}
              disabled={changeStatus.isPending || deleteBusy}
              onClick={() => { setSuspendScope("both"); setSuspendOpen(true); }}
            >
              {allSuspended ? <ArchiveRestore className="ms-1 size-4" /> : <Archive className="ms-1 size-4" />}
              {allSuspended ? "إعادة تفعيل" : "إيقاف"}
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={deleteBusy || changeStatus.isPending}
              onClick={() => { setDeleteScope("both"); setDeleteConfirmText(""); setPendingDeleteIds([]); setDeleteOpen(true); }}
            >
              <Trash2 className="ms-1 size-4" />
              {deleteBusy ? "جارٍ الحذف..." : "حذف"}
            </Button>
          </div>
        </div>
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="flex items-center gap-2"><Mail className="size-4 text-muted-foreground" /><span className="text-muted-foreground">البريد:</span><b className="break-all" dir="ltr">{merchant.email ?? "—"}</b></div>
          <div className="flex items-center gap-2"><Phone className="size-4 text-muted-foreground" /><span className="text-muted-foreground">هاتف النشاط:</span><b dir="ltr">{data.businessPhone || activeSection.businessPhone || "غير مسجل"}</b></div>
          <div className="flex items-center gap-2"><CalendarDays className="size-4 text-muted-foreground" /><span className="text-muted-foreground">تاريخ أول نشاط:</span><b>{date(merchant.createdAt)}</b></div>
          <div className="flex items-center gap-2"><Clock3 className="size-4 text-muted-foreground" /><span className="text-muted-foreground">آخر ظهور:</span><b>{merchant.online ? "الآن" : dateTime(merchant.lastSeenAt)}</b></div>
          <div className="flex items-center gap-2 sm:col-span-2"><Users className="size-4 text-muted-foreground" /><span className="text-muted-foreground">أقسام الحساب:</span><b>{num(merchant.sectionCount)} قسم على نفس حساب الدخول</b></div>
        </div>
      </Card>

      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-bold"><Activity className="size-4" /> أقسام التاجر</h2>
          <SectionSwitcherBar
            sections={sections.map((section) => ({
              id: section.tenantId,
              brand: section.brand,
              label: sectionBrandLabel(section.brand),
              whatsappConnected: section.whatsappStatus === "connected",
              badge: section.status === "suspended"
                ? <Pill tone="destructive" className="ms-1">موقوف</Pill>
                : section.online ? <Pill tone="success" className="ms-1">متصل</Pill> : null,
            }))}
            value={activeSectionId}
            onChange={(nextId) => setSelectedSectionId(nextId)}
          />
        </div>

        <ul className="space-y-0.5 text-xs text-muted-foreground">
          {sections.map((section) => (
            <li key={section.tenantId}>
              <button
                type="button"
                onClick={() => setSelectedSectionId(section.tenantId)}
                className={cn(
                  "inline-flex flex-wrap items-center gap-1.5 rounded px-1 py-0.5 transition-colors hover:text-foreground",
                  section.tenantId === activeSectionId && "text-foreground",
                )}
              >
                <span className="font-medium">{sectionBrandLabel(section.brand)}</span>
                <span aria-hidden="true">·</span>
                <span>{sectionCustomerLabel(section.customerCount)}</span>
                <span aria-hidden="true">·</span>
                <span>{sectionSubscriptionLabel({
                  freeMode: section.platformFreeMode,
                  status: section.subscription?.status,
                  endsAt: section.subscription?.ends_at,
                  trialEndsAt: section.subscription?.trial_ends_at,
                })}</span>
              </button>
            </li>
          ))}
        </ul>

        <div className="space-y-2 rounded-xl border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <b>{activeSection.businessName}</b>
              <Pill tone="info">{sectionBrandLabel(activeBrand)}</Pill>
              <Pill tone={activeSection.status === "suspended" ? "destructive" : "success"}>{statusLabel(activeSection.status)}</Pill>
            </div>
            <Pill tone={activeSection.online ? "success" : activeSection.neverConnected ? "warning" : "muted"}>{activeConnection}</Pill>
          </div>
          <div className="grid gap-x-3 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div><p className="text-[11px] text-muted-foreground">مواعيد التجديد</p><b className="text-sm">{renewalDaysLabel(activeBrand)}</b></div>
            <div><p className="text-[11px] text-muted-foreground">آخر ظهور للقسم</p><b className="text-sm">{activeSection.online ? "الآن" : activeSection.neverConnected ? "لم يتصل بعد" : dateTime(activeSection.lastSeenAt)}</b></div>
            <div><p className="text-[11px] text-muted-foreground">القسم المفتوح حاليًا</p><b className="text-sm">{activeSectionPath ?? "—"}</b></div>
            <div className="flex items-center gap-2"><p className="text-[11px] text-muted-foreground">واتساب القسم</p><Pill tone={whatsappStatusTone}>{whatsappStatusLabel}</Pill></div>
            <div><p className="text-[11px] text-muted-foreground">تاريخ إنشاء القسم</p><b className="text-sm">{date(activeSection.createdAt)}</b></div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Metric label="عدد العملاء الحالي" value={num(usedCapacity)} icon={Users} />
          <Metric label="سجلات اشتراك المنصة" value={num(data.subscriptionRecordCount)} icon={CreditCard} />
          <Metric label="طلبات الاشتراك والتجديد" value={num(data.requests.length)} icon={CalendarDays} />
          <Metric label="الشكاوى المسجلة" value={num(data.issues.length)} icon={MessageSquare} />
        </div>

        <div className="space-y-2 rounded-xl border p-3">
          <h3 className="flex items-center gap-2 text-base font-bold"><CreditCard className="size-4" /> الباقة والاشتراك الحالي</h3>
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={globalFreeMode || trialActive || subscription?.status === "active" ? "success" : "muted"}>{subscriptionState}</Pill>
            <Pill tone="info">{globalFreeMode ? "عدد العملاء مفتوح بدون حد أقصى" : subscription?.customer_limit ? `السعة ${subscription.customer_limit} عميل` : "لا توجد سعة محددة"}</Pill>
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm sm:grid-cols-3">
            <div><p className="text-[11px] text-muted-foreground">بداية الاشتراك المدفوع</p><b className="text-sm">{date(subscription?.starts_at)}</b></div>
            <div><p className="text-[11px] text-muted-foreground">نهاية الاشتراك المدفوع</p><b className="text-sm">{date(subscription?.ends_at)}</b></div>
            <div><p className="text-[11px] text-muted-foreground">بداية الفترة التجريبية</p><b className="text-sm">{date(subscription?.trial_started_at)}</b></div>
            <div><p className="text-[11px] text-muted-foreground">نهاية الفترة التجريبية</p><b className="text-sm">{date(subscription?.trial_ends_at)}</b></div>
            <div><p className="text-[11px] text-muted-foreground">العملاء المستخدمون من السعة</p><b className="text-sm">{globalFreeMode ? `${num(usedCapacity)} / مفتوح` : `${num(usedCapacity)} / ${maxCapacity ? num(maxCapacity) : "—"}`}</b></div>
            <div><p className="text-[11px] text-muted-foreground">حالة سجل الاشتراك</p><b className="text-sm">{statusLabel(subscription?.status)}</b></div>
          </div>
        </div>

        <div className="space-y-3 rounded-xl border p-3">
          <div className="flex items-center gap-2"><MessageSquare className="size-4 text-muted-foreground" /><h3 className="font-bold">الرسائل الخاصة والإشعارات المرسلة للتاجر</h3></div>
          <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); if (message.trim().length >= 3) sendMessage.mutate(message.trim()); }}>
            <textarea
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              rows={3}
              maxLength={500}
              placeholder="اكتب رسالة خاصة للتاجر..."
              className="w-full rounded-lg border bg-background p-3 text-sm outline-none focus:ring-2 focus:ring-primary"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">{message.length}/500</span>
              <Button type="submit" disabled={message.trim().length < 3 || sendMessage.isPending}>
                {sendMessage.isPending ? "جارٍ الإرسال..." : "إرسال رسالة للتاجر"}
              </Button>
            </div>
            {sendMessage.error ? <p className="text-xs text-destructive">{sendMessage.error.message}</p> : null}
            {sendMessage.isSuccess ? <p className="text-xs text-emerald-600">تم إرسال الرسالة للتاجر.</p> : null}
          </form>
        </div>

        <div className="space-y-3 rounded-xl border p-3">
          <h3 className="flex items-center gap-2 text-lg font-bold"><History className="size-5" /> سجل الاشتراكات المسجل</h3>
          {data.subscriptionHistory.length ? data.subscriptionHistory.map((item: any) => (
            <div key={item.id} className="space-y-1 rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2"><b>{statusLabel(item.status)}</b><span className="text-xs text-muted-foreground">{date(item.created_at)}</span></div>
              <p className="text-xs text-muted-foreground">السعة: {item.customer_limit ?? "—"} عميل · البداية: {date(item.starts_at ?? item.trial_started_at)} · النهاية: {date(item.ends_at ?? item.trial_ends_at)}</p>
            </div>
          )) : <p className="text-sm text-muted-foreground">لا توجد سجلات اشتراك لهذا القسم.</p>}
          <p className="text-xs text-muted-foreground">المعروض هو السجلات المحفوظة فعليًا في قاعدة البيانات؛ لا يتم احتساب طلبات الاشتراك على أنها اشتراكات مفعّلة.</p>
        </div>

        <div className="space-y-3 rounded-xl border p-3">
          <h3 className="flex items-center gap-2 text-lg font-bold"><CalendarDays className="size-5" /> طلبات الاشتراك والتجديد وزيادة السعة</h3>
          {data.requests.length ? data.requests.map((item: any) => (
            <div key={item.id} className="space-y-1 rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2"><b>{requestLabel(item.request_type)}</b><Pill tone={item.status === "approved" ? "success" : item.status === "rejected" ? "destructive" : "warning"}>{statusLabel(item.status)}</Pill></div>
              <p className="text-xs text-muted-foreground">التاريخ: {dateTime(item.created_at)} · السعة المطلوبة: {item.requested_customer_limit ?? "—"} · المبلغ: {money(item.amount)}</p>
              {item.payment_method_name_snapshot ? <p className="text-xs">طريقة الدفع: {item.payment_method_name_snapshot}</p> : null}
              {item.merchant_note ? <p className="text-xs">ملاحظة التاجر: {item.merchant_note}</p> : null}
              {item.admin_note ? <p className="text-xs">ملاحظة الإدارة: {item.admin_note}</p> : null}
            </div>
          )) : <p className="text-sm text-muted-foreground">لا توجد طلبات اشتراك أو تجديد مسجلة.</p>}
        </div>

        <div className="space-y-3 rounded-xl border p-3">
          <h3 className="flex items-center gap-2 text-lg font-bold"><MessageSquare className="size-5" /> الشكاوى والبلاغات</h3>
          {data.issues.length ? data.issues.map((item: any) => (
            <div key={item.id} className="space-y-1 rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2"><Pill tone={item.status === "resolved" ? "success" : "warning"}>{statusLabel(item.status)}</Pill><span className="text-xs text-muted-foreground">{dateTime(item.created_at)}</span></div>
              <p>{item.issue_description}</p>
              {item.issue_location ? <p className="text-xs text-muted-foreground">المكان: {item.issue_location}</p> : null}
            </div>
          )) : <p className="text-sm text-muted-foreground">لا توجد شكاوى مسجلة لهذا القسم.</p>}
        </div>
      </Card>

      <Dialog open={suspendOpen} onOpenChange={(open) => { setSuspendOpen(open); if (!open) setSuspendReason(""); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{allSuspended ? "إعادة تفعيل أقسام التاجر" : "إيقاف أقسام التاجر"}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {allSuspended
              ? "اختر الأقسام التي ستُعاد تفعيلها. القسم المفعّل يستطيع الدخول إلى مساحة نشاطه مرة أخرى."
              : "اختر الأقسام التي ستتوقف. القسم الموقوف لا يستطيع التاجر الدخول إليه، وبياناته تبقى محفوظة."}
          </p>
          <RadioGroup value={suspendScope} onValueChange={(value) => setSuspendScope(value as SectionActionScope)} className="gap-2">
            <label className="flex items-center gap-2 rounded-lg border p-3 text-sm">
              <RadioGroupItem value="both" id="suspend-both" />
              <span>كل الأقسام ({num(sections.length)})</span>
            </label>
            <label className="flex items-center gap-2 rounded-lg border p-3 text-sm">
              <RadioGroupItem value="single" id="suspend-single" />
              <span>القسم المحدد فقط: <b>{activeSection.businessName}</b> ({sectionBrandLabel(activeBrand)})</span>
            </label>
          </RadioGroup>
          {!allSuspended ? (
            <div className="space-y-1">
              <Label htmlFor="suspend-reason">سبب الإيقاف (اختياري)</Label>
              <Input id="suspend-reason" value={suspendReason} onChange={(event) => setSuspendReason(event.target.value)} maxLength={1000} placeholder="يظهر للتاجر عند محاولة الدخول" />
            </div>
          ) : null}
          <p className="rounded-lg bg-muted/60 p-2 text-xs text-muted-foreground">
            سيطبق هذا على: <b>{sectionScopeLabel(suspendScope, sections.map((section) => ({ tenantId: section.tenantId, businessName: `${section.businessName} (${sectionBrandLabel(section.brand)})` })), activeSectionId)}</b>
          </p>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setSuspendOpen(false)}>إلغاء</Button>
            <Button
              type="button"
              variant={allSuspended ? "default" : "destructive"}
              disabled={changeStatus.isPending}
              onClick={() => changeStatus.mutate({ scope: suspendScope, status: allSuspended ? "active" : "suspended", reason: suspendReason })}
            >
              {changeStatus.isPending ? "جارٍ التنفيذ..." : allSuspended ? "إعادة التفعيل" : "إيقاف"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteOpen} onOpenChange={(open) => { setDeleteOpen(open); if (!open) { setDeleteConfirmText(""); setDeleteReason(""); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>حذف أقسام التاجر</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            الحذف نهائي ولا يمكن التراجع عنه: يمسح بيانات القسم وعملاءه وفواتيره وملفاته.
            {deletingBoth && sections.length > 1 ? " حذف كل الأقسام يغلق حساب الدخول أيضًا لأنه لن يتبقى له أي قسم." : ""}
          </p>
          <RadioGroup value={deleteScope} onValueChange={(value) => { setDeleteScope(value as SectionActionScope); setDeleteConfirmText(""); }} className="gap-2">
            <label className="flex items-center gap-2 rounded-lg border p-3 text-sm">
              <RadioGroupItem value="both" id="delete-both" />
              <span>كل الأقسام ({num(sections.length)})</span>
            </label>
            <label className="flex items-center gap-2 rounded-lg border p-3 text-sm">
              <RadioGroupItem value="single" id="delete-single" />
              <span>القسم المحدد فقط: <b>{activeSection.businessName}</b> ({sectionBrandLabel(activeBrand)})</span>
            </label>
          </RadioGroup>
          <div className="space-y-1 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
            <p className="font-semibold text-destructive">سيتم حذف:</p>
            <ul className="mt-1 space-y-1">
              {(deletingBoth ? sections : [activeSection]).map((section) => (
                <li key={section.tenantId} className="flex flex-wrap items-center justify-between gap-2">
                  <span>{section.businessName} ({sectionBrandLabel(section.brand)})</span>
                  <span className="text-xs text-muted-foreground">{num(section.customerCount)} عميل</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="space-y-1">
            <Label htmlFor="delete-reason">سبب الحذف (اختياري)</Label>
            <Input id="delete-reason" value={deleteReason} onChange={(event) => setDeleteReason(event.target.value)} maxLength={1000} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="delete-confirm">للتأكيد اكتب <b dir="ltr">DELETE</b></Label>
            <Input id="delete-confirm" dir="ltr" value={deleteConfirmText} onChange={(event) => setDeleteConfirmText(event.target.value)} autoComplete="off" />
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setDeleteOpen(false)}>إلغاء</Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteBusy || deleteConfirmText !== "DELETE"}
              onClick={() => void (pendingDeleteIds.length ? deleteSections(pendingDeleteIds) : confirmDeletion())}
            >
              {deleteBusy ? "جارٍ الحذف..." : pendingDeleteIds.length ? "متابعة الحذف" : "حذف نهائي"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
