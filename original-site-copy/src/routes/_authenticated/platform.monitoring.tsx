import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Activity, ArrowRight, Building2, CheckCircle2, Clock3, Database, RefreshCw, ShieldAlert, XCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getPlatformExcludedApplicationIds, getPlatformExcludedTenantIds, isPlatformOwner } from "@/lib/platform-access";
import { formatDateTime } from "@/lib/rules";
import { Card, ErrorBox, Loading } from "@/components/app/common";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/platform/monitoring")({
  beforeLoad: async () => {
    if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" });
  },
  head: () => ({ meta: [{ title: "مراقبة النظام والنسخ الاحتياطي | إدارة المنصة" }] }),
  component: PlatformMonitoring,
});

async function countRows(table: string, filters: Array<[string, string]> = [], excludeTenantIds: string[] = []) {
  let query = (supabase as any).from(table).select("id", { count: "exact", head: true });
  for (const [column, value] of filters) query = query.eq(column, value);
  for (const excludedId of excludeTenantIds) query = query.neq(table === "tenants" ? "id" : "tenant_id", excludedId);
  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
}

function Metric({ label, value, icon: Icon, hint }: {
  label: string;
  value: number;
  icon: typeof Database;
  hint: string;
}) {
  return (
    <Card className="p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="mt-2 text-3xl font-bold tabular-nums">{value.toLocaleString("ar-EG-u-nu-latn")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
        </div>
        <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><Icon className="size-5" /></span>
      </div>
    </Card>
  );
}

function PlatformMonitoring() {
  const monitoring = useQuery({
    queryKey: ["platform-owner-system-monitoring"],
    queryFn: async () => {
      const excludedTenantIds = await getPlatformExcludedTenantIds();
      const now = new Date().toISOString();
      const excludedApplicationIds = await getPlatformExcludedApplicationIds();
      const [
        tenants,
        activeTenants,
        trialTenants,
        pendingApplications,
        pendingSubscriptionRequests,
        activeSubscriptions,
        expiredSubscriptions,
        openReports,
      ] = await Promise.all([
        countRows("tenants", [], excludedTenantIds),
        countRows("tenants", [["status", "active"]], excludedTenantIds),
        countRows("tenants", [["status", "trial"]], excludedTenantIds),
        (async () => {
          let query = (supabase as any).from("tenant_applications").select("id", { count: "exact", head: true }).eq("status", "pending");
          if (excludedApplicationIds.length) query = query.not("id", "in", `(${excludedApplicationIds.join(",")})`);
          const { count, error } = await query;
          if (error) throw error;
          return count ?? 0;
        })(),
        countRows("platform_subscription_requests", [["status", "pending"]], excludedTenantIds),
        (async () => {
          let query = (supabase as any).from("platform_subscriptions")
            .select("id", { count: "exact", head: true })
            .eq("status", "active")
            .gt("ends_at", now);
          for (const excludedId of excludedTenantIds) query = query.neq("tenant_id", excludedId);
          const { count, error } = await query;
          if (error) throw error;
          return count ?? 0;
        })(),
        (async () => {
          let query = (supabase as any).from("platform_subscriptions")
            .select("id", { count: "exact", head: true })
            .neq("status", "free")
            .not("ends_at", "is", null)
            .lte("ends_at", now);
          for (const excludedId of excludedTenantIds) query = query.neq("tenant_id", excludedId);
          const { count, error } = await query;
          if (error) throw error;
          return count ?? 0;
        })(),
        countRows("merchant_issue_reports", [["status", "open"]], excludedTenantIds),
      ]);
      return {
        tenants,
        activeTenants: activeTenants + trialTenants,
        pendingApplications,
        pendingSubscriptionRequests,
        activeSubscriptions,
        expiredSubscriptions,
        openReports,
        checkedAt: now,
      };
    },
    refetchInterval: 60_000,
  });

  if (monitoring.isLoading) return <Loading label="جارٍ فحص مؤشرات المنصة..." />;
  if (monitoring.error) return <ErrorBox error={monitoring.error} onRetry={() => void monitoring.refetch()} />;

  const data = monitoring.data;
  return (
    <div className="space-y-6" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to="/platform" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><ArrowRight className="size-3" /> الرئيسية</Link>
          <h1 className="text-2xl font-bold">مراقبة النظام والنسخ الاحتياطي</h1>
          <p className="mt-1 text-sm text-muted-foreground">مؤشرات تشغيلية حقيقية من قاعدة البيانات، للمالك فقط.</p>
        </div>
        <Button variant="outline" size="icon" onClick={() => void monitoring.refetch()} aria-label="إعادة الفحص"><RefreshCw className="size-4" /></Button>
      </div>

      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600"><CheckCircle2 className="size-5" /></span>
          <div><p className="font-semibold">الاتصال بقاعدة البيانات يعمل</p><p className="text-xs text-muted-foreground">اكتملت استعلامات الفحص دون أخطاء.</p></div>
        </div>
        <p className="text-xs text-muted-foreground">آخر فحص: {formatDateTime(data.checkedAt)}</p>
      </Card>

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-bold"><Activity className="size-5" /> مؤشرات التشغيل</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <Metric label="إجمالي الأنشطة" value={data.tenants} icon={Building2} hint="كل حسابات التجار المسجلة" />
          <Metric label="الأنشطة المتاحة" value={data.activeTenants} icon={CheckCircle2} hint="النشطة والتجريبية التي يمكنها استخدام الموقع" />
          <Metric label="طلبات الانضمام المعلقة" value={data.pendingApplications} icon={Clock3} hint="تحتاج مراجعة المالك" />
          <Metric label="طلبات الاشتراك المعلقة" value={data.pendingSubscriptionRequests} icon={Clock3} hint="تحتاج مراجعة المالك" />
          <Metric label="الاشتراكات النشطة" value={data.activeSubscriptions} icon={CheckCircle2} hint="نشطة ولم يصل تاريخ انتهائها" />
          <Metric label="الاشتراكات المنتهية" value={data.expiredSubscriptions} icon={XCircle} hint="تجاوزت تاريخ الانتهاء، باستثناء المجانية" />
          <Metric label="بلاغات الدعم المفتوحة" value={data.openReports} icon={ShieldAlert} hint="بلاغات لم تغلق بعد" />
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-bold"><Database className="size-5" /> النسخ الاحتياطي وصحة الخوادم</h2>
        <Card className="space-y-2 p-4">
          <p className="font-semibold">إدارة النسخ الاحتياطي غير مفعّلة من داخل المنصة</p>
          <p className="text-sm leading-6 text-muted-foreground">لم يتم العثور على خدمة نسخ احتياطي أو سجل نسخ يمكن للوحة الإدارة تشغيله أو التحقق منه. لذلك لن نعرض زر إنشاء نسخة أو استعادة وهميًا، ولن ندّعي أن النسخ الاحتياطي يعمل.</p>
        </Card>
        <Card className="space-y-2 p-4">
          <p className="font-semibold">مراقبة موارد الخادم غير متاحة من واجهة التطبيق</p>
          <p className="text-sm leading-6 text-muted-foreground">هذه الصفحة تتحقق من وصول التطبيق إلى قاعدة البيانات وتعرض مؤشرات التشغيل المتاحة فقط. لا تعرض استهلاك المعالج أو الذاكرة أو سجل أعطال الاستضافة؛ هذه البيانات تحتاج تكاملًا آمنًا مع مزود الاستضافة.</p>
        </Card>
      </section>
    </div>
  );
}
