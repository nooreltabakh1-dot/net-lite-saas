import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Building2, Users, ClipboardList, CheckCircle2, Clock3, Bot, ShieldCheck, Store, ArrowLeft, Activity, CreditCard, Bug } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getPlatformExcludedApplicationIds, getPlatformExcludedTenantIds, isPlatformOwner } from "@/lib/platform-access";
import { Card, ErrorBox, Loading, Num, Pill } from "@/components/app/common";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/platform/")({
  beforeLoad: async () => {
    if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" });
  },
  head: () => ({ meta: [{ title: "نظرة عامة | إدارة المنصة" }] }),
  component: PlatformOverview,
});

function Metric({ title, value, hint, icon: Icon }: { title: string; value: number; hint: string; icon: typeof Building2 }) {
  return <Card className="p-4 sm:p-5"><div className="flex items-start justify-between gap-3"><div><p className="text-sm text-muted-foreground">{title}</p><p className="mt-2 text-3xl font-bold"><Num>{value}</Num></p><p className="mt-1 text-xs text-muted-foreground">{hint}</p></div><span className="flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Icon className="size-5" /></span></div></Card>;
}

function PlatformOverview() {
  const tenants = useQuery({ queryKey: ["platform-dashboard-tenant-counts"], queryFn: async () => {
    const excludedTenantIds = await getPlatformExcludedTenantIds();
    const merchantCount = (status?: "active" | "trial" | "suspended") => {
      let query = supabase.from("tenants").select("id", { count: "exact", head: true });
      for (const excludedId of excludedTenantIds) query = query.neq("id", excludedId);
      if (status) query = query.eq("status", status);
      return query;
    };
    const [total, active, trial, suspended] = await Promise.all([
      merchantCount(),
      merchantCount("active"),
      merchantCount("trial"),
      merchantCount("suspended"),
    ]);
    if (total.error) throw total.error;
    if (active.error) throw active.error;
    if (trial.error) throw trial.error;
    if (suspended.error) throw suspended.error;
    return {
      total: total.count ?? 0,
      active: active.count ?? 0,
      trial: trial.count ?? 0,
      available: (active.count ?? 0) + (trial.count ?? 0),
      suspended: suspended.count ?? 0,
    };
  }});
  const applications = useQuery({ queryKey: ["platform-dashboard-application-counts"], queryFn: async () => {
    const excludedApplicationIds = await getPlatformExcludedApplicationIds();
    const totalQuery = supabase.from("tenant_applications").select("id", { count: "exact", head: true });
    const pendingQuery = supabase.from("tenant_applications").select("id", { count: "exact", head: true }).eq("status", "pending");
    if (excludedApplicationIds.length) {
      totalQuery = totalQuery.not("id", "in", `(${excludedApplicationIds.join(",")})`);
      pendingQuery = pendingQuery.not("id", "in", `(${excludedApplicationIds.join(",")})`);
    }
    const [total, pending] = await Promise.all([totalQuery, pendingQuery]);
    if (total.error) throw total.error;
    if (pending.error) throw pending.error;
    return { total: total.count ?? 0, pending: pending.count ?? 0 };
  }});
  const memberships = useQuery({ queryKey: ["platform-memberships-count"], queryFn: async () => {
    const excludedTenantIds = await getPlatformExcludedTenantIds();
    let query = supabase.from("tenant_memberships").select("id", { count: "exact", head: true });
    for (const excludedId of excludedTenantIds) query = query.neq("tenant_id", excludedId);
    const { count, error } = await query;
    if (error) throw error; return count ?? 0;
  }});
  const issueReports = useQuery({ queryKey: ["platform-issue-reports"], queryFn: async () => {
    const db = supabase as any;
    const excludedTenantIds = await getPlatformExcludedTenantIds();
    let reportQuery = db.from("merchant_issue_reports").select("id,tenant_id,issue_description,issue_location,status,created_at").order("created_at", { ascending: false });
    for (const excludedId of excludedTenantIds) reportQuery = reportQuery.neq("tenant_id", excludedId);
    const { data, error } = await reportQuery.limit(30);
    if (error) throw error;
    const ids = [...new Set((data ?? []).map((r: any) => r.tenant_id))];
    const tenants = ids.length ? await db.from("tenants").select("id,name,slug").in("id", ids) : { data: [], error: null };
    if (tenants.error) throw tenants.error;
    const names = new Map((tenants.data ?? []).map((t: any) => [t.id, t.name]));
    return (data ?? []).map((r: any) => ({ ...r, tenant_name: names.get(r.tenant_id) ?? "تاجر" }));
  }});
  if (tenants.isLoading || applications.isLoading || memberships.isLoading || issueReports.isLoading) return <Loading label="جارٍ تجهيز النظرة العامة..." />;
  if (tenants.error) return <ErrorBox error={tenants.error} onRetry={() => void tenants.refetch()} />;
  if (applications.error) return <ErrorBox error={applications.error} onRetry={() => void applications.refetch()} />;
  if (memberships.error) return <ErrorBox error={memberships.error} onRetry={() => void memberships.refetch()} />;
  if (issueReports.error) return <ErrorBox error={issueReports.error} onRetry={() => void issueReports.refetch()} />;
  const pending = applications.data.pending;
  const active = tenants.data.available;
  const suspended = tenants.data.suspended;
  return <div className="space-y-7" dir="rtl">
    <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-primary via-primary to-primary/80 p-5 text-primary-foreground shadow-lg sm:p-7">
      <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div><div className="mb-3 inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold"><ShieldCheck className="size-4" /> مساحة إدارة المالك</div><h1 className="text-2xl font-bold sm:text-3xl">نظرة عامة على المنصة</h1><p className="mt-2 max-w-xl text-sm leading-6 text-primary-foreground/85">ملخص سريع لحالة المنصة، مع أقسام مستقلة لإدارة التجار وطلبات الانضمام.</p></div>
        <Button asChild variant="secondary"><Link to="/assistant"><Bot className="ms-2 size-4" /> المساعد الذكي</Link></Button>
      </div>
      <div className="relative mt-5 flex flex-wrap gap-4 border-t border-white/20 pt-4 text-xs text-primary-foreground/85"><span className="flex items-center gap-1.5"><Activity className="size-4" /> متابعة إدارية</span><span className="flex items-center gap-1.5"><ShieldCheck className="size-4" /> صلاحيات مالك المنصة</span></div>
    </section>
    <section className="space-y-3"><div><h2 className="text-lg font-bold">ملخص المنصة</h2><p className="text-xs text-muted-foreground">أرقام عامة عن الأنشطة وطلبات الانضمام.</p></div>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Metric title="إجمالي الأنشطة" value={tenants.data.total} hint="مساحات التجار المسجلة" icon={Building2}/>
        <Metric title="الأنشطة المتاحة" value={active} hint="النشطة والتجريبية التي يمكنها استخدام الموقع" icon={CheckCircle2}/>
        <Metric title="طلبات تنتظر قرارك" value={pending} hint="تحتاج مراجعة" icon={ClipboardList}/>
        <Metric title="عضويات التجار" value={memberships.data} hint="حسابات مرتبطة بالأنشطة" icon={Users}/>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3"><Card className="flex items-center justify-between p-4"><span className="text-sm text-muted-foreground">الأنشطة التجريبية</span><Pill tone="warning">{tenants.data.trial}</Pill></Card><Card className="flex items-center justify-between p-4"><span className="text-sm text-muted-foreground">الأنشطة الموقوفة</span><Pill tone="destructive">{suspended}</Pill></Card><Card className="flex items-center justify-between p-4"><span className="text-sm text-muted-foreground">كل الطلبات</span><b className="text-lg"><Num>{applications.data.total}</Num></b></Card></div>
    </section>
    <section className="grid gap-3 md:grid-cols-2">
      <Card className="p-5"><div className="flex items-center gap-3"><span className="flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary"><Store className="size-5"/></span><div><h3 className="font-bold">إدارة التجار</h3><p className="text-xs text-muted-foreground">عرض الأنشطة والتحكم في تفعيلها وإيقافها.</p></div></div><Button asChild className="mt-4 w-full"><Link to="/platform/tenants">فتح إدارة التجار <ArrowLeft className="me-2 size-4"/></Link></Button></Card>
      <Card className="p-5"><div className="flex items-center gap-3"><span className="flex size-11 items-center justify-center rounded-xl bg-warning/10 text-warning"><Clock3 className="size-5"/></span><div><h3 className="font-bold">طلبات الانضمام</h3><p className="text-xs text-muted-foreground">مراجعة الطلبات الجديدة وقبولها أو رفضها.</p></div></div><Button asChild variant="outline" className="mt-4 w-full"><Link to="/platform/applications">فتح طلبات الانضمام <ArrowLeft className="me-2 size-4"/></Link></Button></Card>
      </section>
    <section className="grid gap-3 md:grid-cols-2">
      <Card className="p-5 md:col-span-2"><div className="flex items-center gap-3"><span className="flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary"><CreditCard className="size-5"/></span><div><h3 className="font-bold">اشتراكات التجار</h3><p className="text-xs text-muted-foreground">مراجعة إثباتات التحويل، تفعيل الاشتراكات، متابعة الأيام المتبقية وإدارة طرق الدفع.</p></div></div><Button asChild className="mt-4 w-full"><Link to="/platform/subscriptions">إدارة الاشتراكات <ArrowLeft className="me-2 size-4"/></Link></Button></Card>
    </section>
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-lg font-bold">بلاغات مشاكل التجار</h2><p className="text-xs text-muted-foreground">البلاغات المرسلة من التجار مع مكان ظهور المشكلة.</p></div><div className="flex items-center gap-2"><Pill tone="warning">{issueReports.data.length} بلاغ</Pill><Button asChild size="sm" variant="outline"><Link to="/platform/support">فتح صندوق الدعم</Link></Button></div></div>
      {!issueReports.data.length ? <Card className="p-5 text-center text-sm text-muted-foreground">لا توجد بلاغات مشاكل حتى الآن.</Card> : <div className="grid gap-3">{issueReports.data.map((r: any) => <Card key={r.id} className="space-y-2 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2 font-semibold"><Bug className="size-4 text-primary"/>{r.tenant_name}</div><span className="text-xs text-muted-foreground">{new Date(r.created_at).toLocaleString("ar-EG")}</span></div>
        <div className="rounded-lg bg-muted/60 p-3"><p className="mb-1 text-xs font-semibold text-muted-foreground">ما هي المشكلة؟</p><p className="whitespace-pre-wrap text-sm">{r.issue_description}</p></div>
        <div className="rounded-lg bg-muted/60 p-3"><p className="mb-1 text-xs font-semibold text-muted-foreground">مكان المشكلة</p><p className="whitespace-pre-wrap text-sm">{r.issue_location}</p></div>
      </Card>)}</div>}
    </section>
  </div>;
}
