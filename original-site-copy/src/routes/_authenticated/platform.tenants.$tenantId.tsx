import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import {
  Activity, ArrowRight, Archive, ArchiveRestore, Building2, CalendarDays, Clock3, CreditCard,
  Mail, MessageSquare, Phone, Trash2, Users,
} from "lucide-react";
import { Card, ErrorBox, Loading, PageHeader, Pill } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import {
  getPlatformMerchantDetails,
  getPlatformMerchantOperationalDetails,
  sendPlatformMerchantMessage,
  setPlatformMerchantStatus,
} from "@/lib/platform-merchant.functions";
import { isMerchantOnline } from "@/lib/tenant-presence";

export const Route = createFileRoute("/_authenticated/platform/tenants/$tenantId")({
  // This route inherits the platform-owner check from the authenticated parent route.
  head: () => ({ meta: [{ title: "ملف التاجر | إدارة المنصة" }] }),
  component: PlatformMerchantProfile,
});

const date = (value?: string | null) =>
  value ? new Date(value).toLocaleDateString("ar-EG") : "—";
const dateTime = (value?: string | null) =>
  value ? new Date(value).toLocaleString("ar-EG") : "—";
const money = (value?: number | string | null) =>
  value == null ? "—" : Number(value).toLocaleString("ar-EG", { style: "currency", currency: "EGP", maximumFractionDigits: 2 });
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
const statusLabel = (value?: string | null) => STATUS_LABELS[value ?? ""] ?? value ?? "غير محدد";
const requestLabel = (value?: string | null) => REQUEST_LABELS[value ?? ""] ?? value ?? "طلب اشتراك";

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
  const messageFn = useServerFn(sendPlatformMerchantMessage);
  const statusFn = useServerFn(setPlatformMerchantStatus);
  const [message, setMessage] = useState("");
  const [deletePending, setDeletePending] = useState(false);
  const [deleteMessage, setDeleteMessage] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);

  const profile = useQuery({
    queryKey: ["platform-merchant-profile", tenantId],
    queryFn: () => detailsFn({ data: { tenantId } }),
  });
  const operational = useQuery({
    queryKey: ["platform-merchant-profile-operational", tenantId],
    queryFn: () => operationalFn({ data: { tenantId } }),
  });
  const sendMessage = useMutation({
    mutationFn: (body: string) => messageFn({ data: { tenantId, message: body } }),
    onSuccess: async () => {
      setMessage("");
      await queryClient.invalidateQueries({ queryKey: ["platform-merchant-profile-operational", tenantId] });
    },
  });

  const changeStatus = useMutation({
    mutationFn: (status: "active" | "suspended") => statusFn({ data: { tenantId, status } }),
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
    }

    setDeleteBusy(true);
    try {
      const { data: result, error } = await supabase.functions.invoke("delete-tenant-account", {
        body: { confirmation: "DELETE", targetTenantId: tenantId },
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
  if (!profile.data || !operational.data) return <ErrorBox error={new Error("لم يتم العثور على بيانات التاجر.")} onRetry={() => { void profile.refetch(); void operational.refetch(); }} />;

  const tenant = profile.data.tenant;
  const account = profile.data.accountInfo;
  const data = operational.data;
  const subscription = data.subscription;
  const online = isMerchantOnline(tenant.status, data.presence?.last_seen_at ?? null);
  const trialActive = !!subscription?.trial_ends_at && new Date(subscription.trial_ends_at).getTime() > Date.now();
  const subscriptionState = trialActive ? "تجربة مجانية" : statusLabel(subscription?.status);
  const usedCapacity = data.customerCount;
  const maxCapacity = subscription?.customer_limit ?? 0;

  return (
    <main className="space-y-4 p-3 sm:p-4" dir="rtl">
      <Link to="/platform/tenants" className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        <ArrowRight className="size-3" /> العودة لإدارة التجار
      </Link>
      <PageHeader
        title={data.businessName}
        subtitle="ملف التاجر وإدارة حسابه واشتراكه ونشاطه داخل المنصة"
      />

      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold">{data.businessName}</h2>
              <Pill tone={tenant.status === "active" ? "success" : tenant.status === "suspended" ? "destructive" : "warning"}>
                {tenant.status === "active" ? "النشاط فعال" : statusLabel(tenant.status)}
              </Pill>
            </div>
            <p className="mt-1 break-all text-xs text-muted-foreground" dir="ltr">{account.email ?? "لا يوجد بريد مسجل"}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={tenant.status === "suspended" ? "default" : "outline"}
              disabled={changeStatus.isPending || deleteBusy}
              onClick={() => {
                const nextStatus = tenant.status === "suspended" ? "active" : "suspended";
                const prompt = nextStatus === "suspended"
                  ? "سيتم منع التاجر من الدخول إلى مساحة نشاطه حتى إعادة تفعيله. هل تريد إيقافه؟"
                  : "سيتم السماح للتاجر بالدخول إلى مساحة نشاطه مرة أخرى. هل تريد إعادة تفعيله؟";
                if (window.confirm(prompt)) changeStatus.mutate(nextStatus);
              }}
            >
              {tenant.status === "suspended" ? <ArchiveRestore className="ms-1 size-4" /> : <Archive className="ms-1 size-4" />}
              {changeStatus.isPending ? "جارٍ التحديث..." : tenant.status === "suspended" ? "إعادة تفعيل النشاط" : "إيقاف النشاط"}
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
        {deletePending && (
          <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-6 text-amber-800">
            {deleteMessage || "عملية الحذف بدأت وما زالت تحتاج استكمالًا. استخدم زر متابعة الحذف لإكمالها."}
          </p>
        )}
      </Card>

      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Building2 className="size-6" /></span>
            <div className="min-w-0">
              <h2 className="font-bold">{data.businessName}</h2>
              <p className="break-all text-xs text-muted-foreground" dir="ltr">{account.email ?? "لا يوجد بريد مسجل"}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Pill tone={online ? "success" : "muted"}>{online ? "متصل الآن" : "غير متصل"}</Pill>
            <Pill tone={tenant.status === "active" ? "success" : tenant.status === "suspended" ? "destructive" : "warning"}>{tenant.status === "active" ? "النشاط فعال" : statusLabel(tenant.status)}</Pill>
          </div>
        </div>
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="flex items-center gap-2"><Mail className="size-4 text-muted-foreground" /><span className="text-muted-foreground">البريد:</span><b className="break-all" dir="ltr">{account.email ?? "—"}</b></div>
          <div className="flex items-center gap-2"><Phone className="size-4 text-muted-foreground" /><span className="text-muted-foreground">هاتف النشاط:</span><b dir="ltr">{data.businessPhone || "غير مسجل"}</b></div>
          <div className="flex items-center gap-2"><CalendarDays className="size-4 text-muted-foreground" /><span className="text-muted-foreground">تاريخ التسجيل:</span><b>{date(tenant.created_at)}</b></div>
          <div className="flex items-center gap-2"><Clock3 className="size-4 text-muted-foreground" /><span className="text-muted-foreground">آخر ظهور:</span><b>{online ? "الآن" : dateTime(data.presence?.last_seen_at)}</b></div>
        </div>
        <p className="break-all text-xs text-muted-foreground" dir="ltr">Tenant ID: {tenant.id} · {tenant.slug}</p>
      </Card>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="عدد العملاء الحالي" value={usedCapacity.toLocaleString("ar-EG")} icon={Users} />
        <Metric label="سجلات اشتراك المنصة" value={data.subscriptionRecordCount.toLocaleString("ar-EG")} icon={CreditCard} />
        <Metric label="طلبات الاشتراك والتجديد" value={data.requests.length.toLocaleString("ar-EG")} icon={CalendarDays} />
        <Metric label="الشكاوى المسجلة" value={data.issues.length.toLocaleString("ar-EG")} icon={MessageSquare} />
      </div>

      <Card className="space-y-3 p-4">
        <h2 className="font-bold">الباقة والاشتراك الحالي</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone={trialActive || subscription?.status === "active" ? "success" : "muted"}>{subscriptionState}</Pill>
          <Pill tone="info">{subscription?.customer_limit ? `السعة ${subscription.customer_limit} عميل` : "لا توجد سعة محددة"}</Pill>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><p className="text-xs text-muted-foreground">بداية الاشتراك المدفوع</p><b>{date(subscription?.starts_at)}</b></div>
          <div><p className="text-xs text-muted-foreground">نهاية الاشتراك المدفوع</p><b>{date(subscription?.ends_at)}</b></div>
          <div><p className="text-xs text-muted-foreground">بداية الفترة التجريبية</p><b>{date(subscription?.trial_started_at)}</b></div>
          <div><p className="text-xs text-muted-foreground">نهاية الفترة التجريبية</p><b>{date(subscription?.trial_ends_at)}</b></div>
          <div><p className="text-xs text-muted-foreground">العملاء المستخدمون من السعة</p><b>{usedCapacity.toLocaleString("ar-EG")} / {maxCapacity ? maxCapacity.toLocaleString("ar-EG") : "—"}</b></div>
          <div><p className="text-xs text-muted-foreground">حالة سجل الاشتراك</p><b>{statusLabel(subscription?.status)}</b></div>
        </div>
      </Card>

      <Card className="space-y-3 p-4">
        <h2 className="font-bold">سجل الاشتراكات المسجل</h2>
        {data.subscriptionHistory.length ? data.subscriptionHistory.map((item: any) => (
          <div key={item.id} className="space-y-1 rounded-lg border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><b>{statusLabel(item.status)}</b><span className="text-xs text-muted-foreground">{date(item.created_at)}</span></div>
            <p className="text-xs text-muted-foreground">السعة: {item.customer_limit ?? "—"} عميل · البداية: {date(item.starts_at ?? item.trial_started_at)} · النهاية: {date(item.ends_at ?? item.trial_ends_at)}</p>
          </div>
        )) : <p className="text-sm text-muted-foreground">لا توجد سجلات اشتراك لهذا التاجر.</p>}
        <p className="text-xs text-muted-foreground">المعروض هو السجلات المحفوظة فعليًا في قاعدة البيانات؛ لا يتم احتساب طلبات الاشتراك على أنها اشتراكات مفعّلة.</p>
      </Card>

      <Card className="space-y-3 p-4">
        <h2 className="font-bold">طلبات الاشتراك والتجديد وزيادة السعة</h2>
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
        <h2 className="font-bold">الشكاوى والبلاغات</h2>
        {data.issues.length ? data.issues.map((item: any) => (
          <div key={item.id} className="space-y-1 rounded-lg border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><Pill tone={item.status === "resolved" ? "success" : "warning"}>{statusLabel(item.status)}</Pill><span className="text-xs text-muted-foreground">{dateTime(item.created_at)}</span></div>
            <p>{item.issue_description}</p>
            {item.issue_location ? <p className="text-xs text-muted-foreground">المكان: {item.issue_location}</p> : null}
          </div>
        )) : <p className="text-sm text-muted-foreground">لا توجد شكاوى مسجلة لهذا التاجر.</p>}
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
        <div className="space-y-2">
          {data.notifications.length ? data.notifications.map((item: any) => (
            <div key={item.id} className="rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2"><b className="text-sm">{item.title}</b><span className="text-xs text-muted-foreground">{dateTime(item.created_at)}</span></div>
              <p className="mt-1 whitespace-pre-wrap text-sm">{item.body}</p>
              <p className="mt-1 text-xs text-muted-foreground">{item.read_at ? "قرأها التاجر" : "لم تُقرأ بعد"}</p>
            </div>
          )) : <p className="text-sm text-muted-foreground">لا توجد رسائل أو إشعارات محفوظة لهذا التاجر.</p>}
        </div>
      </Card>

      <Card className="space-y-3 p-4">
        <div className="flex items-center gap-2"><Activity className="size-4 text-muted-foreground" /><h2 className="font-bold">سجل الإجراءات الإدارية</h2></div>
        {data.audit.length ? data.audit.map((item: any) => (
          <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 text-sm last:border-0">
            <div><b>{item.action}</b><p className="text-xs text-muted-foreground">{item.entity_table} · {item.old_status ?? "—"} ← {item.new_status ?? "—"}</p></div>
            <span className="text-xs text-muted-foreground">{dateTime(item.created_at)}</span>
          </div>
        )) : <p className="text-sm text-muted-foreground">لا توجد إجراءات إدارية مسجلة.</p>}
      </Card>

      <Card className="space-y-2 p-4">
        <h2 className="font-bold">حالة الحساب</h2>
        <p className="text-sm">حالة نشاط التاجر الحالية: <b>{statusLabel(tenant.status)}</b></p>
        <p className="text-xs text-muted-foreground">إيقاف النشاط يمنع الوصول لمساحة التاجر مع الاحتفاظ ببياناته. الحذف النهائي يمسح بيانات النشاط وملفاته وحساب الدخول المرتبط به بعد تأكيد صريح، ويمكن استكماله على دفعات إذا استغرق وقتًا.</p>
      </Card>
    </main>
  );
}
