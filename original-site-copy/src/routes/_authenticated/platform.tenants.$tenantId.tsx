import { useState } from "react";
import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Building2, MessageSquare, Power, ShieldAlert, Trash2, Wallet, Activity, History, Send, Gauge } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { isPlatformOwner, getPlatformExcludedTenantIds } from "@/lib/platform-access";
import { isMerchantOnline } from "@/lib/tenant-presence";
import { getPlatformMerchantAccountInfo, sendPlatformMerchantMessage } from "@/lib/platform-merchant.functions";
import { Card, EmptyState, ErrorBox, Loading, Pill } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export const Route = createFileRoute("/_authenticated/platform/tenants/$tenantId")({
  beforeLoad: async () => { if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" }); },
  head: () => ({ meta: [{ title: "تفاصيل التاجر | إدارة المنصة" }] }),
  component: PlatformMerchantDetails,
});

const db = supabase as any;
const date = (value?: string | null) => value ? new Date(value).toLocaleDateString("ar-EG") : "—";
const dateTime = (value?: string | null) => value ? new Date(value).toLocaleString("ar-EG") : "—";
const money = (value: number | string | null | undefined) => new Intl.NumberFormat("ar-EG", { maximumFractionDigits: 2 }).format(Number(value ?? 0)) + " جنيه";
const pathLabels: Record<string, string> = {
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
};

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="flex items-start justify-between gap-3 border-b py-2 last:border-0"><span className="text-sm text-muted-foreground">{label}</span><span className="min-w-0 text-end text-sm font-medium">{value}</span></div>;
}

function PlatformMerchantDetails() {
  const { tenantId } = Route.useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [message, setMessage] = useState("");
  const accountInfoFn = useServerFn(getPlatformMerchantAccountInfo);
  const sendMessageFn = useServerFn(sendPlatformMerchantMessage);
  const details = useQuery({
    queryKey: ["platform-merchant-details", tenantId],
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const excluded = await getPlatformExcludedTenantIds();
      if (excluded.includes(tenantId)) throw new Error("هذا الحساب مستثنى من إدارة التجار.");
      const [{ data: tenant, error: tenantError }, { data: presence, error: presenceError }, { data: subscription, error: subscriptionError }, { count: customerCountValue, error: customersError }, { data: requests, error: requestsError }, { data: memberships, error: membershipsError }, accountInfo] = await Promise.all([
        db.from("tenants").select("id,name,slug,status,created_at,updated_at").eq("id", tenantId).maybeSingle(),
        db.from("platform_tenant_presence").select("last_seen_at,current_path").eq("tenant_id", tenantId).maybeSingle(),
        db.from("platform_subscriptions").select("*").eq("tenant_id", tenantId).maybeSingle(),
        db.from("customers").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).neq("status", "archived"),
        db.from("platform_subscription_requests").select("id,request_type,requested_customer_limit,amount,status,created_at,reviewed_at,admin_note").eq("tenant_id", tenantId).order("created_at", { ascending: false }).limit(50),
        db.from("tenant_memberships").select("id").eq("tenant_id", tenantId),
        accountInfoFn({ data: { tenantId } }),
      ]);
      for (const error of [tenantError, presenceError, subscriptionError, customersError, requestsError, membershipsError]) if (error) throw error;
      if (!tenant) return null;
      const relatedEntityIds = [tenantId, subscription?.id, ...(requests ?? []).map((row: any) => row.id), ...(memberships ?? []).map((row: any) => row.id)].filter(Boolean);
      const { data: audit, error: auditError } = await db.from("platform_audit_log")
        .select("id,action,entity_table,entity_id,old_status,new_status,created_at")
        .in("entity_id", relatedEntityIds).order("created_at", { ascending: false }).limit(100);
      if (auditError) throw auditError;
      const customerCount = customerCountValue ?? 0;
      const online = isMerchantOnline(tenant.status, presence?.last_seen_at);
      const approvedRequests = (requests ?? []).filter((row: any) => row.status === "approved" && row.request_type !== "upgrade");
      const remaining = Math.max(0, Number(subscription?.customer_limit ?? 0) - customerCount);
      const capacity = Number(subscription?.customer_limit ?? 0);
      const usage = capacity > 0 ? Math.min(100, Math.round(customerCount / capacity * 100)) : 0;
      const now = Date.now();
      const subscribed = (subscription?.status === "active" && (!subscription.ends_at || new Date(subscription.ends_at).getTime() > now))
        || (!!subscription?.trial_ends_at && new Date(subscription.trial_ends_at).getTime() > now);
      return { tenant, presence, subscription, customerCount, requests: requests ?? [], audit: audit ?? [], accountInfo, online, approvedRequests, remaining, capacity, usage, subscribed };
    },
  });

  const toggle = useMutation({
    mutationFn: async (next: "active" | "suspended") => {
      const excluded = await getPlatformExcludedTenantIds();
      if (excluded.includes(tenantId)) throw new Error("لا يمكن تغيير حالة حساب المالك أو الحساب التجريبي.");
      const { data, error } = await db.from("tenants").update({ status: next }).eq("id", tenantId).select("id,status").maybeSingle();
      if (error) throw error;
      if (!data || data.status !== next) throw new Error("لم يتم تأكيد تغيير حالة النشاط.");
      return data;
    },
    onSuccess: async (row) => {
      toast.success(row.status === "active" ? "تم تفعيل النشاط." : "تم إيقاف النشاط.");
      await qc.invalidateQueries({ queryKey: ["platform-merchant-details", tenantId] });
      await qc.invalidateQueries({ queryKey: ["platform-tenants-directory"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر تغيير حالة النشاط."),
  });
  const send = useMutation({
    mutationFn: async () => sendMessageFn({ data: { tenantId, message: message.trim() } }),
    onSuccess: (result) => {
      toast.success(result.pending ? "تم حفظ الرسالة وجدولة محاولة الإشعار للتاجر." : "تم إرسال الرسالة إلى إشعارات التاجر.");
      setMessage("");
      void qc.invalidateQueries({ queryKey: ["platform-merchant-details", tenantId] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر إرسال الرسالة."),
  });
  const remove = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.functions.invoke("delete-tenant-account", { body: { confirmation: "DELETE", targetTenantId: tenantId } });
      if (error) throw error;
      if (data?.success) return { completed: true, message: "تم حذف النشاط وحساب تسجيل الدخول والبيانات المرتبطة به نهائيًا." };
      if (data?.pending) return { completed: false, message: data.message ?? "الحذف ما زال جاريًا. اضغط متابعة الحذف لاستكماله." };
      throw new Error(data?.error ?? "لم يتم تأكيد اكتمال الحذف.");
    },
    onSuccess: async (result) => {
      if (!result.completed) { toast.message(result.message); return; }
      toast.success(result.message);
      await qc.invalidateQueries({ queryKey: ["platform-tenants-directory"] });
      await navigate({ to: "/platform/tenants" });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر حذف النشاط."),
  });

  if (details.isLoading) return <Loading label="جارٍ تحميل ملف التاجر..." />;
  if (details.error) return <ErrorBox error={details.error} onRetry={() => void details.refetch()} />;
  if (!details.data) return <EmptyState title="التاجر غير موجود" action={<Button asChild><Link to="/platform/tenants">العودة لإدارة التجار</Link></Button>} />;
  const d = details.data;
  const active = d.tenant.status === "active" || d.tenant.status === "trial";
  const currentPath = d.presence?.current_path ?? "";
  const currentSection = currentPath
    ? pathLabels[currentPath]
      ?? (currentPath.startsWith("/customers/") ? "العملاء"
        : currentPath.startsWith("/groups/") ? "خطوط العائلة"
          : currentPath.startsWith("/settings/") ? "الإعدادات"
            : currentPath)
    : "غير متاح حاليًا";

  return <div className="space-y-4" dir="rtl">
    <Link to="/platform/tenants" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowRight className="size-4"/> الرجوع لإدارة التجار</Link>
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-bold">{d.accountInfo.businessName}</h1><p className="mt-1 text-xs text-muted-foreground">ملف التاجر · {d.tenant.slug}</p></div><div className="flex flex-wrap gap-2"><Pill tone={d.online ? "success" : "muted"}>{d.online ? "متصل" : "غير متصل"}</Pill><Pill tone={active ? "success" : "destructive"}>{active ? "النشاط فعال" : "النشاط موقوف"}</Pill></div></div>

    <div className="grid gap-3 sm:grid-cols-2">
      <Card className="space-y-2 p-4"><div className="flex items-center gap-2 font-bold"><Building2 className="size-5 text-primary"/> بيانات النشاط</div>
        <InfoRow label="اسم النشاط" value={d.accountInfo.businessName}/><InfoRow label="تاريخ التسجيل" value={date(d.tenant.created_at)}/><InfoRow label="رقم التواصل" value={d.accountInfo.businessPhone || "غير مسجل"}/><InfoRow label="البريد الإلكتروني" value={d.accountInfo.email || "غير متاح"}/>
      </Card>
      <Card className="space-y-2 p-4"><div className="flex items-center gap-2 font-bold"><Activity className="size-5 text-primary"/> حالة الاتصال</div>
        <InfoRow label="الحالة" value={<Pill tone={d.online ? "success" : "muted"}>{d.online ? "متصل" : "غير متصل"}</Pill>}/><InfoRow label="آخر ظهور" value={d.online ? "متصل الآن" : dateTime(d.presence?.last_seen_at)}/><InfoRow label="القسم الحالي" value={d.online ? currentSection : "غير متصل"}/>
      </Card>
      <Card className="space-y-2 p-4"><div className="flex items-center gap-2 font-bold"><Wallet className="size-5 text-primary"/> الاشتراك وسعته</div>
        <InfoRow label="حالة الاشتراك" value={<Pill tone={d.subscribed ? "success" : d.subscription?.status === "free" ? "muted" : "destructive"}>{d.subscribed ? "مشترك" : d.subscription?.status === "free" || !d.subscription ? "غير مشترك" : "منتهي"}</Pill>}/><InfoRow label="بداية الاشتراك" value={date(d.subscription?.starts_at)}/><InfoRow label="ينتهي في" value={date(d.subscription?.ends_at ?? d.subscription?.trial_ends_at)}/><InfoRow label="مدة الاشتراك" value={(d.subscription?.starts_at ?? d.subscription?.trial_started_at) && (d.subscription?.ends_at ?? d.subscription?.trial_ends_at) ? Math.max(0, Math.ceil((new Date(d.subscription.ends_at ?? d.subscription.trial_ends_at).getTime() - new Date(d.subscription.starts_at ?? d.subscription.trial_started_at).getTime()) / 86_400_000)) + " يوم" : "—"}/><InfoRow label="سعة الاشتراك" value={d.capacity ? d.capacity + " عميل" : "غير محددة"}/>
        <div className="rounded-xl bg-muted/60 p-3"><div className="mb-2 flex items-center justify-between text-xs"><span>استخدام السعة</span><strong>{d.customerCount} / {d.capacity || "—"}</strong></div><div className="h-2 overflow-hidden rounded-full bg-background"><div className="h-full rounded-full bg-primary" style={{ width: d.usage + "%" }}/></div><div className="mt-2 flex justify-between text-xs text-muted-foreground"><span>المتبقي: {d.capacity ? d.remaining : "—"}</span><span>{d.usage}%</span></div>{d.usage >= 80 && d.capacity > 0 && <p className="mt-2 text-xs text-amber-700">اقترب التاجر من الحد الأقصى للعملاء.</p>}</div>
      </Card>
      <Card className="space-y-2 p-4"><div className="flex items-center gap-2 font-bold"><Gauge className="size-5 text-primary"/> إحصائيات النشاط</div>
        <div className="grid grid-cols-2 gap-2"><div className="rounded-xl bg-muted/60 p-3"><p className="text-xs text-muted-foreground">إجمالي العملاء</p><p className="mt-1 text-2xl font-bold">{d.customerCount}</p></div><div className="rounded-xl bg-muted/60 p-3"><p className="text-xs text-muted-foreground">الاشتراكات المعتمدة</p><p className="mt-1 text-2xl font-bold">{d.approvedRequests.length}</p></div></div>
        <InfoRow label="عدد طلبات الاشتراك" value={d.requests.length}/><InfoRow label="عدد مرات الاشتراك/التجديد المعتمدة" value={d.approvedRequests.length}/>
      </Card>
    </div>

    <Card className="space-y-3 p-4"><div className="flex items-center gap-2 font-bold"><MessageSquare className="size-5 text-primary"/> رسالة خاصة للتاجر</div><p className="text-xs text-muted-foreground">ستظهر الرسالة في إشعارات هذا التاجر فقط، وسيتم إرسال Push للأجهزة المفعّلة لديه.</p><Textarea rows={4} maxLength={1000} value={message} disabled={send.isPending} onChange={event => setMessage(event.target.value)} placeholder="اكتب رسالتك للتاجر هنا..."/><div className="flex items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{message.length}/1000</span><Button disabled={send.isPending || message.trim().length < 3} onClick={() => { if (window.confirm("تأكيد إرسال هذه الرسالة إلى هذا التاجر فقط؟")) send.mutate(); }}><Send className="ms-2 size-4"/> {send.isPending ? "جارٍ الإرسال..." : "إرسال الرسالة"}</Button></div></Card>

    <Card className="space-y-3 p-4"><div className="flex items-center gap-2 font-bold"><History className="size-5 text-primary"/> سجل الاشتراكات والطلبات</div>
      {!d.requests.length ? <EmptyState title="لا توجد طلبات اشتراك مسجلة لهذا التاجر"/> : d.requests.map((row: any) => <div key={row.id} className="rounded-xl border p-3"><div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm">{row.request_type === "upgrade" ? "زيادة سعة" : row.request_type === "renew" ? "تجديد اشتراك" : "اشتراك جديد"}</strong><Pill tone={row.status === "approved" ? "success" : row.status === "pending" ? "warning" : "destructive"}>{row.status === "approved" ? "معتمد" : row.status === "pending" ? "قيد المراجعة" : "مرفوض"}</Pill></div><div className="mt-2 grid grid-cols-2 gap-2 text-xs text-muted-foreground"><span>الحد المطلوب: {row.requested_customer_limit} عميل</span><span>المبلغ: {money(row.amount)}</span><span>تاريخ الطلب: {dateTime(row.created_at)}</span><span>تاريخ المراجعة: {dateTime(row.reviewed_at)}</span></div>{row.admin_note && <p className="mt-2 text-xs">ملاحظة الإدارة: {row.admin_note}</p>}</div>)}
    </Card>

    <Card className="space-y-3 p-4"><div className="flex items-center gap-2 font-bold"><History className="size-5 text-primary"/> سجل الإجراءات الإدارية</div>
      {!d.audit.length ? <EmptyState title="لا توجد إجراءات إدارية مسجلة بعد"/> : d.audit.map((row: any) => <div key={row.id} className="flex items-start justify-between gap-3 border-b py-2 last:border-0"><div><p className="text-sm font-medium">{row.action === "UPDATE" ? "تعديل بيانات النشاط" : row.action === "DELETE" ? "حذف النشاط" : "إنشاء النشاط"}</p><p className="text-xs text-muted-foreground">{row.old_status ?? "—"} ← {row.new_status ?? "—"}</p></div><span className="text-xs text-muted-foreground">{dateTime(row.created_at)}</span></div>)}
    </Card>

    <Card className="space-y-3 border-destructive/30 p-4"><div className="flex items-center gap-2 font-bold"><ShieldAlert className="size-5 text-destructive"/> إجراءات إدارة النشاط</div><p className="text-xs text-muted-foreground">إيقاف النشاط يمنع التاجر من استخدام مساحة العمل مع الاحتفاظ ببياناته. الحذف النهائي يمسح بيانات النشاط وملفاته وحساب تسجيل الدخول ولا يمكن التراجع عنه.</p>
      <div className="grid gap-2 sm:grid-cols-2"><Button variant={active ? "destructive" : "default"} disabled={toggle.isPending} onClick={() => { const next = active ? "suspended" : "active"; if (window.confirm(active ? "تأكيد إيقاف نشاط التاجر؟" : "تأكيد إعادة تفعيل نشاط التاجر؟")) toggle.mutate(next); }}><Power className="ms-2 size-4"/>{active ? "إيقاف النشاط" : "إعادة تفعيل النشاط"}</Button><Button variant="destructive" disabled={remove.isPending} onClick={() => { if (window.confirm("تحذير نهائي: سيتم حذف جميع بيانات النشاط والعملاء والاشتراكات والحجوزات والفواتير والملفات وحساب تسجيل الدخول. لا يمكن التراجع. هل تريد بدء الحذف؟")) remove.mutate(); }}>{remove.isPending ? "جارٍ الحذف..." : <><Trash2 className="ms-2 size-4"/> حذف النشاط نهائيًا</>}</Button></div>
      {remove.isSuccess && !remove.data.completed && <Button className="w-full" variant="outline" onClick={() => remove.mutate()}>متابعة الحذف</Button>}
    </Card>
  </div>;
}
