import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, RefreshCw, BarChart3, Building2, CreditCard, ClipboardList, LifeBuoy, CheckCircle2, Clock3, XCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getPlatformExcludedApplicationIds, getPlatformExcludedTenantIds, isPlatformOwner } from "@/lib/platform-access";
import { Card, ErrorBox, Loading } from "@/components/app/common";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/platform/reports")({
  beforeLoad: async () => { if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" }); },
  head: () => ({ meta: [{ title: "التقارير والإحصائيات | إدارة المنصة" }] }),
  component: PlatformReports,
});

async function exactCount(table: string, filters: Array<[string,string]> = [], excludeTenantIds: string[] = []) {
  let query = (supabase as any).from(table).select("id", { count: "exact", head: true });
  for (const [column,value] of filters) query = query.eq(column,value);
  for (const excludedId of excludeTenantIds) query = query.neq(table === "tenants" ? "id" : "tenant_id", excludedId);
  const { count,error } = await query;
  if (error) throw error;
  return count ?? 0;
}

function Stat({ label,value,icon:Icon,hint }: {label:string;value:number;icon:typeof Building2;hint?:string}) {
  return <Card className="p-4 sm:p-5"><div className="flex items-start justify-between gap-3"><div><p className="text-sm text-muted-foreground">{label}</p><p className="mt-2 text-3xl font-bold tabular-nums">{value.toLocaleString("ar-EG-u-nu-latn")}</p>{hint&&<p className="mt-1 text-xs text-muted-foreground">{hint}</p>}</div><span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><Icon className="size-5"/></span></div></Card>;
}

function PlatformReports() {
  const report = useQuery({ queryKey:["platform-owner-reports"],queryFn:async()=>{
    const now=new Date().toISOString();
    const excludedTenantIds = await getPlatformExcludedTenantIds();
    const excludedApplicationIds = await getPlatformExcludedApplicationIds();
    const applicationCount = (status?: string) => {
      let query = (supabase as any).from("tenant_applications").select("id", { count: "exact", head: true });
      if (status) query = query.eq("status", status);
      if (excludedApplicationIds.length) query = query.not("id", "in", `(${excludedApplicationIds.join(",")})`);
      return query;
    };
    const [tenants,activeTenants,suspendedTenants,applications,pendingApplications,approvedApplications,rejectedApplications,subscriptions,activeSubscriptions,expiredSubscriptions,pendingPayments,approvedPayments,rejectedPayments,openReports,progressReports,resolvedReports]=await Promise.all([
      exactCount("tenants", [], excludedTenantIds),exactCount("tenants",[["status","active"]], excludedTenantIds),exactCount("tenants",[["status","suspended"]], excludedTenantIds),
      applicationCount(),applicationCount("pending"),applicationCount("approved"),applicationCount("rejected"),
      exactCount("platform_subscriptions", [], excludedTenantIds),exactCount("platform_subscriptions",[["status","active"]], excludedTenantIds),
      exactCount("platform_subscriptions",[["status","expired"]], excludedTenantIds),
      exactCount("platform_subscription_requests",[["status","pending"]], excludedTenantIds),exactCount("platform_subscription_requests",[["status","approved"]], excludedTenantIds),exactCount("platform_subscription_requests",[["status","rejected"]], excludedTenantIds),
      exactCount("merchant_issue_reports",[["status","open"]], excludedTenantIds),exactCount("merchant_issue_reports",[["status","in_progress"]], excludedTenantIds),exactCount("merchant_issue_reports",[["status","resolved"]], excludedTenantIds),
    ]);
    let activeQuery = (supabase as any).from("platform_subscriptions").select("id",{count:"exact",head:true}).eq("status","active").gt("ends_at",now);
    let timeExpiredQuery = (supabase as any).from("platform_subscriptions").select("id",{count:"exact",head:true}).eq("status","active").lte("ends_at",now);
    for (const excludedId of excludedTenantIds) {
      activeQuery = activeQuery.neq("tenant_id", excludedId);
      timeExpiredQuery = timeExpiredQuery.neq("tenant_id", excludedId);
    }
    const [{count:currentlyActive,error:activeError},{count:timeExpired,error:expiredError}] = await Promise.all([activeQuery,timeExpiredQuery]);
    if(activeError)throw activeError;
    if(expiredError)throw expiredError;
    return {tenants,activeTenants,suspendedTenants,applications,pendingApplications,approvedApplications,rejectedApplications,subscriptions,activeSubscriptions:currentlyActive??0,expiredSubscriptions:expiredSubscriptions+(timeExpired??0),pendingPayments,approvedPayments,rejectedPayments,openReports,progressReports,resolvedReports};
  }});
  if(report.isLoading)return <Loading label="جارٍ تجهيز تقارير المنصة من قاعدة البيانات..."/>;
  if(report.error)return <ErrorBox error={report.error} onRetry={()=>void report.refetch()}/>;
  const d=report.data;
  return <div className="space-y-6" dir="rtl">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><Link to="/platform" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><ArrowRight className="size-3"/> الرئيسية</Link><h1 className="text-2xl font-bold">التقارير والإحصائيات</h1><p className="mt-1 text-sm text-muted-foreground">مؤشرات تشغيلية مباشرة من قاعدة البيانات، بصلاحيات المالك فقط.</p></div><Button variant="outline" size="icon" onClick={()=>void report.refetch()} aria-label="تحديث التقارير"><RefreshCw className="size-4"/></Button></div>
    <section className="space-y-3"><h2 className="flex items-center gap-2 text-lg font-bold"><Building2 className="size-5"/> التجار والأنشطة</h2><div className="grid grid-cols-2 gap-3 lg:grid-cols-3"><Stat label="إجمالي الأنشطة" value={d.tenants} icon={Building2}/><Stat label="أنشطة نشطة" value={d.activeTenants} icon={CheckCircle2}/><Stat label="أنشطة موقوفة" value={d.suspendedTenants} icon={XCircle}/></div></section>
    <section className="space-y-3"><h2 className="flex items-center gap-2 text-lg font-bold"><ClipboardList className="size-5"/> طلبات الانضمام</h2><div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Stat label="إجمالي الطلبات" value={d.applications} icon={ClipboardList}/><Stat label="قيد المراجعة" value={d.pendingApplications} icon={Clock3}/><Stat label="مقبولة" value={d.approvedApplications} icon={CheckCircle2}/><Stat label="مرفوضة" value={d.rejectedApplications} icon={XCircle}/></div></section>
    <section className="space-y-3"><h2 className="flex items-center gap-2 text-lg font-bold"><CreditCard className="size-5"/> الاشتراكات وطلبات الدفع</h2><div className="grid grid-cols-2 gap-3 lg:grid-cols-3"><Stat label="سجلات الاشتراك" value={d.subscriptions} icon={CreditCard}/><Stat label="اشتراكات سارية الآن" value={d.activeSubscriptions} icon={CheckCircle2} hint="الحالة نشطة وتاريخ الانتهاء لم يحن"/><Stat label="اشتراكات منتهية" value={d.expiredSubscriptions} icon={XCircle}/><Stat label="طلبات دفع معلقة" value={d.pendingPayments} icon={Clock3}/><Stat label="طلبات دفع معتمدة" value={d.approvedPayments} icon={CheckCircle2}/><Stat label="طلبات دفع مرفوضة" value={d.rejectedPayments} icon={XCircle}/></div><p className="text-xs text-muted-foreground">هذه إحصائيات لعدد الطلبات وليست إجمالي إيرادات مالية. لم يتم احتساب الإيرادات من دون تقرير مالي موحد موثوق.</p></section>
    <section className="space-y-3"><h2 className="flex items-center gap-2 text-lg font-bold"><LifeBuoy className="size-5"/> الدعم الفني</h2><div className="grid grid-cols-2 gap-3 lg:grid-cols-3"><Stat label="بلاغات مفتوحة" value={d.openReports} icon={Clock3}/><Stat label="قيد المتابعة" value={d.progressReports} icon={BarChart3}/><Stat label="تم حلها" value={d.resolvedReports} icon={CheckCircle2}/></div></section>
  </div>;
}
