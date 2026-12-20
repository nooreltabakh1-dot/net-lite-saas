import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import {
  Activity, ArrowRight, Archive, ArchiveRestore, Building2, CalendarDays, Clock3, CreditCard,
  History, Mail, MessageCircle, MessageSquare, Phone, Trash2, Users,
} from "lucide-react";
import { Card, ErrorBox, Loading, Pill } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import {
  getPlatformMerchantDetails,
  getPlatformMerchantOperationalDetails,
  getPlatformMerchantAccountActivities,
  sendPlatformMerchantMessage,
  setPlatformMerchantStatus,
} from "@/lib/platform-merchant.functions";
import { isMerchantOnline } from "@/lib/tenant-presence";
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
const sectionLabel = (path?: string | null) => (path ? SECTION_LABELS[path] ?? path : null);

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
  const detailsFn = useServerFn(getPlatformMerchantDetails);
  const operationalFn = useServerFn(getPlatformMerchantOperationalDetails);
  const accountActivitiesFn = useServerFn(getPlatformMerchantAccountActivities);
  const messageFn = useServerFn(sendPlatformMerchantMessage);
  const statusFn = useServerFn(setPlatformMerchantStatus);
  const [message, setMessage] = useState("");
  const [deletePending, setDeletePending] = useState(false);
  const [deleteMessage, setDeleteMessage] = useState("");
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);

  const profile = useQuery({
    queryKey: ["platform-merchant-profile", tenantId],
    queryFn: () => detailsFn({ data: { tenantId } }),
    staleTime: 30_000,
  });
  const operational = useQuery({
    queryKey: ["platform-merchant-profile-operational", tenantId],
    queryFn: () => operationalFn({ data: { tenantId } }),
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  });
  const accountActivities = useQuery({
    queryKey: ["platform-merchant-account-activities", tenantId],
    queryFn: () => accountActivitiesFn({ data: { tenantId } }),
    staleTime: 30_000,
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
    mutationFn: (body: string) => messageFn({ data: { tenantId, message: body } }),
    onSuccess: async () => {
      setMessage("");
      await queryClient.invalidateQueries({ queryKey: ["platform-merchant-profile-operational", tenantId] });
    },
  });

  const changeStatus = useMutation({
    mutationFn: (input: { status: "active" | "suspended"; reason?: string }) => statusFn({ data: { tenantId, ...input } }),
    onSuccess: async (result) => {
      await Promise.all([
        profile.refetch(),
        operational.refetch(),
        queryClient.invalidateQueries({ queryKey: ["platform-tenants-directory"] }),
      ]);
      window.alert(result.status === "suspended" ? "تم إيقاف نشاط التاجر ومنعه من الدخول لمساحة النشاط." : "تمت إعادة تفعيل نشاط التاجر.");
    },
    onError: (error) => window.alert(error instanceof Error ? error.message : "تعذر تغيير حالة النشاط."),
  });

  const handleMerchantDeletion = async () => {
    let reasonToSave = deleteReason;
    if (!deletePending) {
      const confirmed = window.confirm(
        "تحذير: الحذف النهائي سيمسح مساحة النشاط وبياناته وملفاته وحساب تسجيل الدخول المرتبط به. لا يمكن التراجع عن الحذف. هل تريد المتابعة؟",
      );
      if (!confirmed) return;
      const typed = window.prompt("لتأكيد الحذف النهائي، اكتب DELETE بالحروف الإنجليزية الكبيرة:");
      if (typed !== "DELETE") {
        window.alert("لم يتم الحذف؛ كلمة التأكيد غير مطابقة.");
        return;
      }
      const reason = window.prompt("سبب الحذف النهائي (اختياري):");
      if (reason === null) return;
      reasonToSave = reason.trim();
      setDeleteReason(reasonToSave);
    }

    setDeleteBusy(true);
    try {
      const { data: result, error } = await supabase.functions.invoke("delete-tenant-account", {
        body: { confirmation: "DELETE", targetTenantId: tenantId, reason: reasonToSave },
      });
      if (error) throw error;
      if (result?.success) {
        window.alert("اكتملت عملية حذف التاجر وبيانات النشاط.");
        await navigate({ to: "/platform/tenants", replace: true });
        return;
      }
      if (result?.pending) {
        setDeletePending(true);
        setDeleteMessage(result.message ?? "عملية الحذف لم تكتمل بعد؛ يمكنك متابعة الخطوات المتبقية بأمان.");
        window.alert(result.message ?? "الحذف ما زال قيد التنفيذ. اضغط متابعة الحذف بعد قليل.");
        return;
      }
      throw new Error(result?.error ?? "لم يصل تأكيد اكتمال الحذف.");
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "تعذر تنفيذ الحذف.");
    } finally {
      setDeleteBusy(false);
    }
  };

  if (profile.isLoading || operational.isLoading) return <Loading label="جارٍ تحميل ملف التاجر وبيانات الاشتراك..." />;
  if (profile.error) return <ErrorBox error={profile.error} onRetry={() => void profile.refetch()} />;
  if (operational.error) return <ErrorBox error={operational.error} onRetry={() => void operational.refetch()} />;
  if (accountActivities.error) return <ErrorBox error={accountActivities.error} onRetry={() => void accountActivities.refetch()} />;
  if (!profile.data || !operational.data || !accountActivities.data) return <Loading label="جارٍ تحميل أنشطة حساب التاجر..." />;

  const tenant = profile.data.tenant;
  const account = profile.data.accountInfo;
  const data = operational.data;
  const subscription = data.subscription;
  const online = isMerchantOnline(tenant.status, data.presence?.last_seen_at ?? null);
  const currentSection = online ? sectionLabel(data.presence?.current_path) : null;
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

  return (
    <main className="space-y-4 p-3 sm:p-4" dir="rtl">
      <Link to="/platform/tenants" className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        <ArrowRight className="size-3" /> العودة لإدارة التجار
      </Link>
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold">حساب التاجر: {accountActivities.data.accountName}</h2>
            <p className="text-xs text-muted-foreground">{accountActivities.data.email ?? "لا يوجد بريد مسجل"} · {accountActivities.data.activities.length.toLocaleString("ar-EG-u-nu-latn")} نشاط تابع لنفس الحساب</p>
          </div>
          <Pill tone="info">حساب واحد</Pill>
        </div>
        <p className="text-xs text-muted-foreground">كل بطاقة تمثل نشاطًا مستقلًا؛ الاشتراك والعملاء والسعة والحالة لا يتم دمجها بين الأنشطة.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {accountActivities.data.activities.map((activity: any) => {
            const activitySubscription = activity.subscription;
            const activityTrialExpired = activitySubscription?.status === "free"
              && !!activitySubscription?.trial_ends_at
              && new Date(activitySubscription.trial_ends_at).getTime() <= Date.now();
            const activityCapacity = activity.platformFreeMode
              ? "مفتوح بدون حد أقصى"
              : activityTrialExpired ? "10 عملاء"
                : activitySubscription?.customer_limit ? activitySubscription.customer_limit + " عميل" : "—";
            const activityPaidExpired = activitySubscription?.status === "expired"
              || (!!activitySubscription?.ends_at
                && activitySubscription.status !== "free"
                && new Date(activitySubscription.ends_at).getTime() <= Date.now());
            const activityPaidActive = activitySubscription?.status === "active"
              && !!activitySubscription?.ends_at
              && new Date(activitySubscription.ends_at).getTime() > Date.now();
            const activitySubscriptionStatus = activity.platformFreeMode
              ? "الموقع مجاني حاليًا"
              : activityTrialExpired || activityPaidExpired ? "منتهي"
                : activityPaidActive ? "مشترك"
                  : activitySubscription?.status === "free" ? "مجاني"
                    : activitySubscription ? statusLabel(activitySubscription.status) : "غير مشترك";
            return (
              <Link key={activity.tenantId} to="/platform/tenants/$tenantId" params={{ tenantId: activity.tenantId }}>
                <div className={activity.tenantId === tenantId ? "h-full rounded-xl border border-primary bg-primary/5 p-3" : "h-full rounded-xl border p-3 transition-colors hover:bg-muted/50"}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <b>{activity.businessName}</b>
                    <Pill tone={activity.status === "active" ? "success" : "destructive"}>{activity.status === "active" ? "نشط" : activity.status === "suspended" ? "موقوف" : activity.status}</Pill>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Pill tone={activityPaidActive || activity.platformFreeMode ? "success" : activityTrialExpired || activityPaidExpired ? "destructive" : "muted"}>{activitySubscriptionStatus}</Pill>
                    <Pill tone="info">العملاء: {activity.customerCount.toLocaleString("ar-EG-u-nu-latn")}</Pill>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-muted-foreground">
                    <p>السعة: <b className="text-foreground">{activityCapacity}</b></p>
                    <p>انتهاء الاشتراك: <b className="text-foreground">{date(activitySubscription?.ends_at ?? activitySubscription?.trial_ends_at)}</b></p>
                    <p>تاريخ الإنشاء: <b className="text-foreground">{date(activity.createdAt)}</b></p>
                  </div>
                  <p className="mt-2 text-[11px] text-primary">{activity.tenantId === tenantId ? "النشاط المعروض حاليًا" : "اضغط لفتح بيانات هذا النشاط"}</p>
                </div>
              </Link>
            );
          })}
        </div>
      </Card>
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center justify-center gap-3 text-center">
              <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Building2 className="size-6" /></span>
              <h2 className="text-center font-bold">{data.businessName}</h2>
            </div>
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={online ? "success" : "muted"}>{online ? "متصل الآن" : "غير متصل"}</Pill>
            <Button
              size="sm"
              variant={tenant.status === "suspended" ? "default" : "outline"}
              disabled={changeStatus.isPending || deleteBusy}
              onClick={() => {
                const nextStatus = tenant.status === "suspended" ? "active" : "suspended";
                if (nextStatus === "suspended") {
                  if (!window.confirm("سيتم منع التاجر من الدخول إلى مساحة نشاطه. هل تريد إيقافه؟")) return;
                  const reason = window.prompt("سبب الإيقاف (اختياري):");
                  if (reason === null) return;
                  changeStatus.mutate({ status: nextStatus, reason: reason.trim() });
                } else {
                  if (window.confirm("سيتم السماح للتاجر بالدخول إلى مساحة نشاطه مرة أخرى. هل تريد إعادة تفعيله؟")) {
                    changeStatus.mutate({ status: nextStatus });
                  }
                }
              }}
            >
              {tenant.status === "suspended" ? <ArchiveRestore className="ms-1 size-4" /> : <Archive className="ms-1 size-4" />}
              {changeStatus.isPending ? "جارٍ التحديث..." : tenant.status === "suspended" ? "إعادة تفعيل" : "إيقاف النشاط"}
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={deleteBusy || changeStatus.isPending}
              onClick={() => void handleMerchantDeletion()}
            >
              <Trash2 className="ms-1 size-4" />
              {deleteBusy ? "جارٍ الحذف..." : deletePending ? "متابعة الحذف" : "حذف نهائي"}
            </Button>
          </div>
        </div>
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="flex items-center gap-2"><Mail className="size-4 text-muted-foreground" /><span className="text-muted-foreground">البريد:</span><b className="break-all" dir="ltr">{account.email ?? "—"}</b></div>
          <div className="flex items-center gap-2"><Phone className="size-4 text-muted-foreground" /><span className="text-muted-foreground">هاتف النشاط:</span><b dir="ltr">{data.businessPhone || "غير مسجل"}</b></div>
          <div className="flex items-center gap-2"><MessageCircle className="size-4 text-muted-foreground" /><span className="text-muted-foreground">واتساب:</span><Pill tone={whatsappStatusTone}>{whatsappStatusLabel}</Pill></div>
          <div className="flex items-center gap-2"><CalendarDays className="size-4 text-muted-foreground" /><span className="text-muted-foreground">تاريخ التسجيل:</span><b>{date(tenant.created_at)}</b></div>
          <div className="flex items-center gap-2"><Clock3 className="size-4 text-muted-foreground" /><span className="text-muted-foreground">آخر ظهور:</span><b>{online ? "الآن" : dateTime(data.presence?.last_seen_at)}</b></div>
          {currentSection ? (
            <div className="flex items-center gap-2 sm:col-span-2">
              <Activity className="size-4 text-muted-foreground" />
              <span className="text-muted-foreground">القسم الحالي:</span>
              <b>{currentSection}</b>
            </div>
          ) : null}
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="عدد العملاء الحالي" value={usedCapacity.toLocaleString("ar-EG-u-nu-latn")} icon={Users} />
        <Metric label="سجلات اشتراك المنصة" value={data.subscriptionRecordCount.toLocaleString("ar-EG-u-nu-latn")} icon={CreditCard} />
        <Metric label="طلبات الاشتراك والتجديد" value={data.requests.length.toLocaleString("ar-EG-u-nu-latn")} icon={CalendarDays} />
        <Metric label="الشكاوى المسجلة" value={data.issues.length.toLocaleString("ar-EG-u-nu-latn")} icon={MessageSquare} />
      </div>

      <Card className="space-y-2 p-3">
        <h2 className="flex items-center gap-2 text-base font-bold"><CreditCard className="size-4" /> الباقة والاشتراك الحالي</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone={globalFreeMode || trialActive || subscription?.status === "active" ? "success" : "muted"}>{subscriptionState}</Pill>
          <Pill tone="info">{globalFreeMode ? "عدد العملاء مفتوح بدون حد أقصى" : subscription?.customer_limit ? `السعة ${subscription.customer_limit} عميل` : "لا توجد سعة محددة"}</Pill>
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm sm:grid-cols-3">
          <div><p className="text-[11px] text-muted-foreground">بداية الاشتراك المدفوع</p><b className="text-sm">{date(subscription?.starts_at)}</b></div>
          <div><p className="text-[11px] text-muted-foreground">نهاية الاشتراك المدفوع</p><b className="text-sm">{date(subscription?.ends_at)}</b></div>
          <div><p className="text-[11px] text-muted-foreground">بداية الفترة التجريبية</p><b className="text-sm">{date(subscription?.trial_started_at)}</b></div>
          <div><p className="text-[11px] text-muted-foreground">نهاية الفترة التجريبية</p><b className="text-sm">{date(subscription?.trial_ends_at)}</b></div>
          <div><p className="text-[11px] text-muted-foreground">العملاء المستخدمون من السعة</p><b className="text-sm">{globalFreeMode ? `${usedCapacity.toLocaleString("ar-EG-u-nu-latn")} / مفتوح` : `${usedCapacity.toLocaleString("ar-EG-u-nu-latn")} / ${maxCapacity ? maxCapacity.toLocaleString("ar-EG-u-nu-latn") : "—"}`}</b></div>
          <div><p className="text-[11px] text-muted-foreground">حالة سجل الاشتراك</p><b className="text-sm">{statusLabel(subscription?.status)}</b></div>
        </div>
      </Card>

      <Card className="space-y-3 p-4">
        <div className="flex items-center gap-2"><MessageSquare className="size-4 text-muted-foreground" /><h2 className="font-bold">الرسائل الخاصة والإشعارات المرسلة للتاجر</h2></div>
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
      </Card>

      <Card className="space-y-3 p-4">
        <h2 className="flex items-center gap-2 text-lg font-bold"><History className="size-5" /> سجل الاشتراكات المسجل</h2>
        {data.subscriptionHistory.length ? data.subscriptionHistory.map((item: any) => (
          <div key={item.id} className="space-y-1 rounded-lg border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><b>{statusLabel(item.status)}</b><span className="text-xs text-muted-foreground">{date(item.created_at)}</span></div>
            <p className="text-xs text-muted-foreground">السعة: {item.customer_limit ?? "—"} عميل · البداية: {date(item.starts_at ?? item.trial_started_at)} · النهاية: {date(item.ends_at ?? item.trial_ends_at)}</p>
          </div>
        )) : <p className="text-sm text-muted-foreground">لا توجد سجلات اشتراك لهذا التاجر.</p>}
        <p className="text-xs text-muted-foreground">المعروض هو السجلات المحفوظة فعليًا في قاعدة البيانات؛ لا يتم احتساب طلبات الاشتراك على أنها اشتراكات مفعّلة.</p>
      </Card>

      <Card className="space-y-3 p-4">
        <h2 className="flex items-center gap-2 text-lg font-bold"><CalendarDays className="size-5" /> طلبات الاشتراك والتجديد وزيادة السعة</h2>
        {data.requests.length ? data.requests.map((item: any) => (
          <div key={item.id} className="space-y-1 rounded-lg border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><b>{requestLabel(item.request_type)}</b><Pill tone={item.status === "approved" ? "success" : item.status === "rejected" ? "destructive" : "warning"}>{statusLabel(item.status)}</Pill></div>
            <p className="text-xs text-muted-foreground">التاريخ: {dateTime(item.created_at)} · السعة المطلوبة: {item.requested_customer_limit ?? "—"} · المبلغ: {money(item.amount)}</p>
            {item.payment_method_name_snapshot ? <p className="text-xs">طريقة الدفع: {item.payment_method_name_snapshot}</p> : null}
            {item.merchant_note ? <p className="text-xs">ملاحظة التاجر: {item.merchant_note}</p> : null}
            {item.admin_note ? <p className="text-xs">ملاحظة الإدارة: {item.admin_note}</p> : null}
          </div>
        )) : <p className="text-sm text-muted-foreground">لا توجد طلبات اشتراك أو تجديد مسجلة.</p>}
      </Card>

      <Card className="space-y-3 p-4">
        <h2 className="flex items-center gap-2 text-lg font-bold"><MessageSquare className="size-5" /> الشكاوى والبلاغات</h2>
        {data.issues.length ? data.issues.map((item: any) => (
          <div key={item.id} className="space-y-1 rounded-lg border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><Pill tone={item.status === "resolved" ? "success" : "warning"}>{statusLabel(item.status)}</Pill><span className="text-xs text-muted-foreground">{dateTime(item.created_at)}</span></div>
            <p>{item.issue_description}</p>
            {item.issue_location ? <p className="text-xs text-muted-foreground">المكان: {item.issue_location}</p> : null}
          </div>
        )) : <p className="text-sm text-muted-foreground">لا توجد شكاوى مسجلة لهذا التاجر.</p>}
      </Card>


    </main>
  );
}
