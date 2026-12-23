import { createFileRoute, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Building2, Users, ClipboardList, MessageSquareWarning, UserRound, Wallet } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getPlatformExcludedTenantIds, isPlatformOwner } from "@/lib/platform-access";
import { isMerchantOnline } from "@/lib/tenant-presence";
import { Card, ErrorBox, Loading, Num, PageHeader } from "@/components/app/common";

export const Route = createFileRoute("/_authenticated/platform/")({
  beforeLoad: async () => {
    if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" });
  },
  head: () => ({ meta: [{ title: "الرئيسية | إدارة المنصة" }] }),
  component: PlatformOverview,
});

function Metric({ title, value, icon: Icon, hint }: {
  title: string;
  value: number | string;
  icon: typeof Building2;
  hint?: string;
}) {
  return (
    <Card className="h-full p-4">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Icon className="size-4 shrink-0" />
        <span>{title}</span>
      </div>
      <p className="mt-3 text-3xl font-bold tabular-nums">
        {typeof value === "number" ? <Num>{value}</Num> : value}
      </p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </Card>
  );
}

function PlatformOverview() {
  const metrics = useQuery({
    queryKey: ["platform-owner-home-metrics"],
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const excludedTenantIds = await getPlatformExcludedTenantIds();
      const excludeTenants = (query: any) => {
        for (const tenantId of excludedTenantIds) query = query.neq("tenant_id", tenantId);
        return query;
      };
      const excludeTenantRows = (query: any) => {
        for (const tenantId of excludedTenantIds) query = query.neq("id", tenantId);
        return query;
      };

      const now = new Date();
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
      const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString();

      let merchantsQuery = supabase.from("tenants").select("id").limit(5000);
      let paidMerchantsQuery = (supabase as any).from("platform_subscriptions")
        .select("tenant_id", { count: "exact", head: true })
        .eq("status", "active")
        .gt("ends_at", now.toISOString());
      let activeMerchantsQuery = supabase.from("tenants").select("id,status").in("status", ["active", "trial"]);
      let customersQuery = supabase.from("customers").select("id", { count: "exact", head: true }).neq("status", "archived");
      let requestsQuery = (supabase as any).from("platform_subscription_requests").select("id", { count: "exact", head: true }).eq("status", "pending");
      let complaintsQuery = (supabase as any).from("merchant_issue_reports")
        .select("id", { count: "exact", head: true })
        .in("status", ["open", "in_progress"]);
      let revenueQuery = (supabase as any).from("platform_revenue_entries")
        .select("amount")
        .gte("approved_at", monthStart)
        .lt("approved_at", nextMonthStart);

      merchantsQuery = excludeTenantRows(merchantsQuery);
      paidMerchantsQuery = excludeTenants(paidMerchantsQuery);
      activeMerchantsQuery = excludeTenantRows(activeMerchantsQuery);
      customersQuery = excludeTenants(customersQuery);
      requestsQuery = excludeTenants(requestsQuery);
      complaintsQuery = excludeTenants(complaintsQuery);
      revenueQuery = excludeTenants(revenueQuery);

      const [merchants, paidMerchants, eligibleMerchants, customers, requests, complaints, revenue] = await Promise.all([
        merchantsQuery,
        paidMerchantsQuery,
        activeMerchantsQuery,
        customersQuery,
        requestsQuery,
        complaintsQuery,
        revenueQuery,
      ]);

      for (const result of [merchants, paidMerchants, eligibleMerchants, customers, requests, complaints, revenue]) {
        if (result.error) throw result.error;
      }

      // One merchant is one owner account, exactly how إدارة التجار groups the same
      // rows: several sections of one owner count once, and a tenant with no owner
      // record counts on its own. Counting tenant rows here made this card disagree
      // with the merchant list as soon as an owner had a second section.
      const merchantTenantIds = (merchants.data ?? []).map((tenant: { id: string }) => tenant.id);
      const { data: merchantOwners, error: merchantOwnersError } = merchantTenantIds.length
        ? await supabase.from("tenant_memberships")
            .select("tenant_id,user_id")
            .in("tenant_id", merchantTenantIds)
            .eq("role", "owner")
        : { data: [], error: null };
      if (merchantOwnersError) throw merchantOwnersError;
      const ownerByTenant = new Map<string, string>();
      for (const row of merchantOwners ?? []) {
        if (!ownerByTenant.has(row.tenant_id)) ownerByTenant.set(row.tenant_id, row.user_id);
      }
      const merchantAccountCount = new Set(
        merchantTenantIds.map((tenantId: string) => ownerByTenant.get(tenantId) ?? `tenant:${tenantId}`),
      ).size;

      // Count merchants who have a fresh workspace heartbeat, not everyone
      // whose subscription/status is active. The heartbeat is sent every 45s
      // while a merchant workspace is visible; the shared online window is 2m.
      const eligibleTenantIds = (eligibleMerchants.data ?? []).map((tenant: { id: string }) => tenant.id);
      const { data: presence, error: presenceError } = eligibleTenantIds.length
        ? await (supabase as any).from("platform_tenant_presence")
            .select("tenant_id,last_seen_at")
            .in("tenant_id", eligibleTenantIds)
        : { data: [], error: null };
      if (presenceError) throw presenceError;
      const lastSeenByTenant = new Map(
        (presence ?? []).map((item: { tenant_id: string; last_seen_at: string }) => [item.tenant_id, item.last_seen_at]),
      );
      const onlineMerchants = (eligibleMerchants.data ?? []).filter((tenant: { id: string; status: string }) =>
        isMerchantOnline(tenant.status, lastSeenByTenant.get(tenant.id)),
      ).length;

      const monthlyRevenue = (revenue.data ?? []).reduce(
        (total: number, row: { amount: number | string | null }) => total + Number(row.amount ?? 0),
        0,
      );

      return {
        merchants: merchantAccountCount,
        paidMerchants: paidMerchants.count ?? 0,
        activeMerchants: onlineMerchants,
        subscriptionRequests: requests.count ?? 0,
        complaints: complaints.count ?? 0,
        customers: customers.count ?? 0,
        monthlyRevenue,
      };
    },
  });

  if (metrics.isLoading) return <Loading label="جارٍ تحميل أرقام المنصة..." />;
  if (metrics.error) return <ErrorBox error={metrics.error} onRetry={() => void metrics.refetch()} />;

  const data = metrics.data;
  const revenueLabel = new Intl.NumberFormat("ar-EG-u-nu-latn", {
    maximumFractionDigits: 2,
  }).format(data.monthlyRevenue) + " جنيه";

  return (
    <div className="space-y-5" dir="rtl">
      <PageHeader title="الرئيسية" subtitle="ملخص أداء المنصة وحسابات التجار" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Metric title="إجمالي عدد التجار" value={data.merchants} icon={Building2} />
        <Metric title="التجار المشتركين في الخطة المدفوعة" value={data.paidMerchants} icon={Wallet} />
        <Metric title="التجار الناشطون حاليًا" value={data.activeMerchants} icon={Users} />
        <Metric title="طلبات الاشتراك قيد المراجعة" value={data.subscriptionRequests} icon={ClipboardList} />
        <Metric title="الشكاوى" value={data.complaints} icon={MessageSquareWarning} />
        <Metric
          title="إجمالي عدد العملاء"
          value={data.customers}
          icon={UserRound}
          hint="مجموع العملاء غير المؤرشفين لدى جميع التجار"
        />
        <Metric title="إيراد الموقع هذا الشهر" value={revenueLabel} icon={Wallet} />
      </div>
    </div>
  );
}
