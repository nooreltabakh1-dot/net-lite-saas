import { useMemo, useState } from "react";
import { createFileRoute, Link, Outlet, redirect, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Store, RefreshCw, Users, CalendarDays, Clock3 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getPlatformExcludedTenantIds, isPlatformOwner } from "@/lib/platform-access";
import { isMerchantOnline } from "@/lib/tenant-presence";
import { formatDate, formatDateTime } from "@/lib/rules";
import { getPlatformMerchantDirectoryNames } from "@/lib/platform-merchant.functions";
import { Card, ErrorBox, Loading, EmptyState, Pill, PageHeader, SearchBox, Segmented } from "@/components/app/common";
import { useShowMore } from "@/components/app/show-more";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/platform/tenants")({
  beforeLoad: async () => { if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" }); },
  head: () => ({ meta: [{ title: "إدارة التجار | إدارة المنصة" }] }),
  component: PlatformTenants,
});

type MerchantTab = "all" | "subscribed" | "unsubscribed" | "expired";
const date = (value?: string | null) => value ? formatDate(value) : "—";
const dateTime = (value?: string | null) => value ? formatDateTime(value) : "—";
const duration = (start?: string | null, end?: string | null) => start && end
  ? Math.max(0, Math.ceil((new Date(end).getTime() - new Date(start).getTime()) / 86_400_000)) + " يوم"
  : "—";

function PlatformTenants() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<MerchantTab>("all");
  const directoryNamesFn = useServerFn(getPlatformMerchantDirectoryNames);
  const merchants = useQuery({
    queryKey: ["platform-tenants-directory"],
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const excludedTenantIds = await getPlatformExcludedTenantIds();
      let tenantQuery = supabase.from("tenants")
        .select("id,name,slug,status,created_at,updated_at")
        .order("created_at", { ascending: false })
        .limit(5000);
      for (const id of excludedTenantIds) tenantQuery = tenantQuery.neq("id", id);
      const [
        { data: tenants, error: tenantError },
        { data: subscriptions, error: subscriptionError },
        { data: billingSettings, error: billingSettingsError },
      ] = await Promise.all([
        tenantQuery,
        (supabase as any).from("platform_subscriptions").select("tenant_id,status,starts_at,ends_at,trial_started_at,trial_ends_at,customer_limit").limit(5000),
        (supabase as any).from("platform_billing_settings")
          .select("free_mode,discount_percent,discount_audience,discount_started_at").eq("id", true).single(),
      ]);
      if (tenantError) throw tenantError;
      if (subscriptionError) throw subscriptionError;
      if (billingSettingsError) throw billingSettingsError;
      // Read all non-archived customer tenant IDs in bounded pages so the
      // directory count does not silently stop at the Data API row limit.
      const customers: Array<{ tenant_id: string }> = [];
      for (let offset = 0; ; offset += 1000) {
        const { data: batch, error: customerError } = await (supabase as any).from("customers")
          .select("tenant_id").neq("status", "archived").order("created_at", { ascending: true })
          .range(offset, offset + 999);
        if (customerError) throw customerError;
        customers.push(...(batch ?? []));
        if (!batch || batch.length < 1000) break;
      }
      const ids = (tenants ?? []).map((tenant: any) => tenant.id);
      const [businessNames, presenceResult] = await Promise.all([
        ids.length ? directoryNamesFn({ data: { tenantIds: ids } }) : Promise.resolve([]),
        ids.length
        ? await (supabase as any).from("platform_tenant_presence").select("tenant_id,last_seen_at").in("tenant_id", ids)
        : Promise.resolve({ data: [], error: null }),
      ]);
      const { data: presence, error: presenceError } = presenceResult;
      if (presenceError) throw presenceError;
      const subscriptionByTenant = new Map((subscriptions ?? []).map((row: any) => [row.tenant_id, row]));
      const businessNameByTenant = new Map((businessNames ?? []).map((row: any) => [row.tenant_id, row.business_name]));
      const customerCounts = new Map<string, number>();
      for (const customer of customers ?? []) customerCounts.set(customer.tenant_id, (customerCounts.get(customer.tenant_id) ?? 0) + 1);
      const lastSeen = new Map((presence ?? []).map((row: any) => [row.tenant_id, row.last_seen_at]));
      const now = Date.now();
      const activities = (tenants ?? []).map((tenant: any) => {
        const subscription: any = subscriptionByTenant.get(tenant.id);
        const paidActive = subscription?.status === "active"
          && !!subscription.ends_at
          && new Date(subscription.ends_at).getTime() > now;
        const expired = !!subscription
          && subscription.status !== "free"
          && !!subscription.ends_at
          && new Date(subscription.ends_at).getTime() <= now;
        const merchantIsNewForDiscount = !!billingSettings?.discount_started_at
          && new Date(tenant.created_at).getTime() >= new Date(billingSettings.discount_started_at).getTime();
        const discountAudience = billingSettings?.discount_audience ?? "none";
        const merchantDiscountApplies = Number(billingSettings?.discount_percent ?? 0) > 0 && (
          discountAudience === "all"
          || (discountAudience === "new" && merchantIsNewForDiscount)
          || (discountAudience === "existing" && !merchantIsNewForDiscount)
        );
        const last_seen_at = lastSeen.get(tenant.id) ?? null;
        const account = (businessNames ?? []).find((row: any) => row.tenant_id === tenant.id);
        return {
          ...tenant,
          business_name: businessNameByTenant.get(tenant.id) || tenant.name,
          owner_user_id: account?.owner_user_id ?? null,
          account_name: account?.account_name ?? null,
          account_email: account?.account_email ?? null,
          subscription: subscription ?? null,
          subscription_state: paidActive ? "subscribed" : expired ? "expired" : "unsubscribed",
          platform_free_mode: billingSettings?.free_mode === true,
          merchant_discount_percent: merchantDiscountApplies ? Number(billingSettings.discount_percent) : 0,
          has_logged_in: lastSeen.has(tenant.id),
          last_seen_at,
          online: isMerchantOnline(tenant.status, last_seen_at),
          customer_count: customerCounts.get(tenant.id) ?? 0,
        };
      });

      // A merchant is one authenticated owner account. Its activities stay as
      // separate records so subscriptions, capacity, and customer data never merge.
      const accounts = new Map<string, any>();
      for (const activity of activities) {
        const key = activity.owner_user_id ?? `tenant:${activity.id}`;
        const account = accounts.get(key) ?? {
          id: activity.id,
          owner_user_id: activity.owner_user_id,
          account_name: activity.account_name,
          account_email: activity.account_email,
          activities: [],
        };
        account.activities.push(activity);
        accounts.set(key, account);
      }
      return [...accounts.values()].map((account: any) => {
        const accountActivities = account.activities as any[];
        const first = accountActivities[0];
        const subscriptionStates = accountActivities.map((item) => item.subscription_state);
        const subscription_state = subscriptionStates.includes("subscribed")
          ? "subscribed"
          : subscriptionStates.includes("expired") ? "expired" : "unsubscribed";
        const latestSeen = accountActivities
          .map((item) => item.last_seen_at)
          .filter(Boolean)
          .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] ?? null;
        return {
          ...first,
          id: first.id,
          business_name: account.account_name || first.business_name,
          account_name: account.account_name || first.business_name,
          account_email: account.account_email,
          activities: accountActivities,
          subscription_state,
          customer_count: accountActivities.reduce((total, item) => total + item.customer_count, 0),
          online: accountActivities.some((item) => item.online),
          last_seen_at: latestSeen,
          has_logged_in: accountActivities.some((item) => item.has_logged_in),
          merchant_discount_percent: Math.max(...accountActivities.map((item) => item.merchant_discount_percent)),
        };
      });
    },
  });

  const rows = useMemo(() => {
    const all = merchants.data ?? [];
    const term = search.trim().toLocaleLowerCase("ar");
    return all.filter((merchant: any) => {
      const matchesSearch = !term || [
        merchant.account_name, merchant.account_email, merchant.business_name,
        ...merchant.activities.flatMap((activity: any) => [activity.business_name, activity.name, activity.slug]),
      ].some((value) => String(value ?? "").toLocaleLowerCase("ar").includes(term));
      return matchesSearch && (tab === "all" || merchant.subscription_state === tab);
    });
  }, [merchants.data, search, tab]);
  const counts = useMemo(() => {
    const all = merchants.data ?? [];
    return {
      all: all.length,
      subscribed: all.filter((item: any) => item.subscription_state === "subscribed").length,
      unsubscribed: all.filter((item: any) => item.subscription_state === "unsubscribed").length,
      expired: all.filter((item: any) => item.subscription_state === "expired").length,
    };
  }, [merchants.data]);
  const { visible, more } = useShowMore(rows, `${tab}|${search}`);

  // This file route is the parent of /platform/tenants/$tenantId.
  // Render its child route instead of leaving the directory visible above it.
  if (pathname.startsWith("/platform/tenants/")) return <Outlet />;

  if (merchants.isLoading) return <Loading label="جارٍ تحميل بيانات التجار..." />;
  if (merchants.error) return <ErrorBox error={merchants.error} onRetry={() => void merchants.refetch()} />;

  return <div className="space-y-4" dir="rtl">
    <Link to="/platform" className="inline-flex items-center gap-1 text-xs text-muted-foreground"><ArrowRight className="size-3"/> الرئيسية</Link>
    <PageHeader title="إدارة التجار" subtitle="إدارة حسابات الأنشطة التجارية واشتراكاتها" action={<Button variant="outline" size="icon" onClick={() => void merchants.refetch()} aria-label="تحديث"><RefreshCw className="size-4"/></Button>} />
    <SearchBox value={search} onChange={setSearch} placeholder="ابحث باسم النشاط أو رابطه"/>
    <p className="text-xs text-muted-foreground">إجمالي عدد التجار: <strong className="font-semibold text-foreground tabular-nums">{counts.all.toLocaleString("ar-EG-u-nu-latn")}</strong></p>
    <Segmented
      value={tab}
      onChange={setTab}
      options={[
        { value: "all", label: "الكل" },
        { value: "subscribed", label: "التجار المشتركين" },
        { value: "unsubscribed", label: "التجار غير المشتركين" },
        { value: "expired", label: "منتهية اشتراكاتهم" },
      ]}
    />
    {!visible.length ? <EmptyState title="لا يوجد تجار في هذا القسم" hint={search ? "جرّب كلمة بحث مختلفة." : "سيظهر التجار هنا حسب حالة اشتراكهم."}/> : <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {visible.map((merchant: any) => {
        const subscription = merchant.subscription;
        const trialExpired = subscription?.status === "free" && !!subscription?.trial_ends_at && new Date(subscription.trial_ends_at).getTime() <= Date.now();
        const effectiveCustomerLimit = merchant.platform_free_mode ? null : trialExpired ? 10 : subscription?.customer_limit;
        const online = merchant.online;
        return <Card key={merchant.id} className="h-full p-0">
          <a href={`/platform/tenants/${merchant.id}`} className="block space-y-3 rounded-xl p-3 text-start">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2"><span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Store className="size-4"/></span><div className="min-w-0"><h2 className="truncate font-bold">{merchant.account_name || merchant.business_name}</h2><p className="truncate text-[11px] text-muted-foreground">{merchant.account_email || "حساب التاجر"}</p></div></div>
              <Pill tone={online ? "success" : "muted"}>{online ? "متصل" : "غير متصل"}</Pill>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Pill tone="info">{merchant.activities.length.toLocaleString("ar-EG-u-nu-latn")} نشاط</Pill>
              {merchant.activities.map((activity: any) => (
                <Pill key={activity.id} tone={activity.subscription_state === "subscribed" ? "success" : activity.subscription_state === "expired" ? "destructive" : "muted"}>
                  {activity.business_name}: {activity.subscription_state === "subscribed" ? "مشترك" : activity.subscription_state === "expired" ? "منتهي" : "غير مشترك"}
                </Pill>
              ))}
              {merchant.status === "suspended" ? <Pill tone="destructive">يوجد نشاط موقوف</Pill> : !merchant.has_logged_in ? <Pill tone="warning">لم يسجل الدخول بعد</Pill> : null}
            </div>
            <div className="grid grid-cols-1 gap-x-3 gap-y-1.5 text-[11px] sm:grid-cols-2">
              <div className="flex items-center gap-2 text-muted-foreground"><CalendarDays className="size-3.5 shrink-0"/> أول تسجيل نشاط: {date(merchant.created_at)}</div>
              <div className="flex items-center gap-2 text-muted-foreground"><Users className="size-4 shrink-0"/> إجمالي العملاء عبر الأنشطة: <strong className="text-foreground">{merchant.customer_count}</strong></div>
              <div className="flex items-center gap-2 text-muted-foreground"><Clock3 className="size-4 shrink-0"/>{online ? "آخر ظهور: الآن" : "آخر ظهور: " + dateTime(merchant.last_seen_at)}</div>
              <div className="text-muted-foreground">حالة الاشتراكات: <strong className="text-foreground">{merchant.subscription_state === "subscribed" ? "يوجد نشاط مشترك" : merchant.subscription_state === "expired" ? "يوجد اشتراك منتهي" : "لا يوجد اشتراك مدفوع نشط"}</strong></div>
            </div>
          </a>
        </Card>;
      })}
    </div>}
    {more}
  </div>;
}
