import { useMemo, useState } from "react";
import { beginMerchantNavigationDiagnostic, recordMerchantNavigationStage } from "@/lib/merchant-navigation-diagnostics";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Store, RefreshCw, Users, CalendarDays, Clock3 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getPlatformExcludedTenantIds, isPlatformOwner } from "@/lib/platform-access";
import { isMerchantOnline } from "@/lib/tenant-presence";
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
const date = (value?: string | null) => value ? new Date(value).toLocaleDateString("ar-EG") : "—";
const dateTime = (value?: string | null) => value ? new Date(value).toLocaleString("ar-EG") : "—";
const duration = (start?: string | null, end?: string | null) => start && end
  ? Math.max(0, Math.ceil((new Date(end).getTime() - new Date(start).getTime()) / 86_400_000)) + " يوم"
  : "—";

function PlatformTenants() {
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<MerchantTab>("all");
  const [navigationDiagnostic, setNavigationDiagnostic] = useState("");
  const directoryNamesFn = useServerFn(getPlatformMerchantDirectoryNames);
  const merchants = useQuery({
    queryKey: ["platform-tenants-directory"],
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const excludedTenantIds = await getPlatformExcludedTenantIds();
      let tenantQuery = supabase.from("tenants")
        .select("id,name,slug,status,created_at,updated_at")
        .order("created_at", { ascending: false })
        .limit(5000);
      for (const id of excludedTenantIds) tenantQuery = tenantQuery.neq("id", id);
      const [{ data: tenants, error: tenantError }, { data: subscriptions, error: subscriptionError }] = await Promise.all([
        tenantQuery,
        (supabase as any).from("platform_subscriptions").select("tenant_id,status,starts_at,ends_at,trial_started_at,trial_ends_at,customer_limit").limit(5000),
      ]);
      if (tenantError) throw tenantError;
      if (subscriptionError) throw subscriptionError;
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
      return (tenants ?? []).map((tenant: any) => {
        const subscription: any = subscriptionByTenant.get(tenant.id);
        const trialActive = !!subscription?.trial_ends_at && new Date(subscription.trial_ends_at).getTime() > now;
        const paidActive = subscription?.status === "active" && (!subscription.ends_at || new Date(subscription.ends_at).getTime() > now);
        const expired = !!subscription && subscription.status !== "free" && !!subscription.ends_at && new Date(subscription.ends_at).getTime() <= now;
        const last_seen_at = lastSeen.get(tenant.id) ?? null;
        return {
          ...tenant,
          business_name: businessNameByTenant.get(tenant.id) || tenant.name,
          subscription: subscription ?? null,
          subscription_state: paidActive || trialActive ? "subscribed" : expired ? "expired" : "unsubscribed",
          last_seen_at,
          online: isMerchantOnline(tenant.status, last_seen_at),
          customer_count: customerCounts.get(tenant.id) ?? 0,
        };
      });
    },
  });

  const rows = useMemo(() => {
    const all = merchants.data ?? [];
    const term = search.trim().toLocaleLowerCase("ar");
    return all.filter((merchant: any) => {
      const matchesSearch = !term || [merchant.business_name, merchant.name, merchant.slug].some((value) => String(value ?? "").toLocaleLowerCase("ar").includes(term));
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

  if (merchants.isLoading) return <Loading label="جارٍ تحميل بيانات التجار..." />;
  if (merchants.error) return <ErrorBox error={merchants.error} onRetry={() => void merchants.refetch()} />;

  return <div className="space-y-4" dir="rtl">
    <Link to="/platform" className="inline-flex items-center gap-1 text-xs text-muted-foreground"><ArrowRight className="size-3"/> الرئيسية</Link>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <a
        href="/platform/page-test"
        className="inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
      >
        اختبار فتح صفحة جديدة
      </a>
      <span className="text-xs text-muted-foreground">صفحة اختبار مستقلة بدون بيانات</span>
    </div>
    <PageHeader title="إدارة التجار" subtitle="إدارة حسابات الأنشطة التجارية واشتراكاتها" action={<Button variant="outline" size="icon" onClick={() => void merchants.refetch()} aria-label="تحديث"><RefreshCw className="size-4"/></Button>} />
    <SearchBox value={search} onChange={setSearch} placeholder="ابحث باسم النشاط أو رابطه"/>
    {navigationDiagnostic ? <Card className="border border-amber-500/40 bg-amber-500/5 p-3 text-sm" role="status">{navigationDiagnostic}</Card> : null}
    <Card className="flex items-center justify-between gap-3 p-4">
      <span className="text-sm text-muted-foreground">إجمالي عدد التجار الكلي</span>
      <strong className="text-2xl tabular-nums">{counts.all.toLocaleString("ar-EG")}</strong>
    </Card>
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
        const online = merchant.online;
        return <Card key={merchant.id} className="h-full p-0">
          <Link to="/platform/tenants/$tenantId" params={{ tenantId: merchant.id }} onClick={() => { beginMerchantNavigationDiagnostic(merchant.id); setNavigationDiagnostic("تم تسجيل ضغطة البطاقة. نراقب الآن هل بدأ مسار صفحة التاجر ووصل لفحص الصلاحيات."); window.setTimeout(() => { const expectedPath = `/platform/tenants/${merchant.id}`; const currentPath = window.location.pathname; const reachedProfilePath = currentPath === expectedPath || currentPath === `${expectedPath}/`; if (!reachedProfilePath) { recordMerchantNavigationStage("navigation_timeout_path_mismatch", `expected=${expectedPath}; actual=${currentPath}`); setNavigationDiagnostic(`تم التقاط الضغط، لكن مسار ملف التاجر المتوقع لم يظهر خلال 4 ثوانٍ. المسار الحالي: ${currentPath}. سجل التشخيص محفوظ.`); } else { recordMerchantNavigationStage("profile_path_reached_waiting_for_render", `path=${currentPath}`); setNavigationDiagnostic("وصل عنوان الصفحة إلى مسار ملف التاجر، وننتظر تأكيد ظهور محتوى الصفحة."); } }, 4000); }} className="block space-y-3 rounded-xl p-4 text-start">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3"><span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Store className="size-5"/></span><div className="min-w-0"><h2 className="truncate font-bold">{merchant.business_name}</h2><p className="truncate text-xs text-muted-foreground" dir="ltr">{merchant.slug}</p></div></div>
              <Pill tone={online ? "success" : "muted"}>{online ? "متصل" : "غير متصل"}</Pill>
            </div>
            <div className="flex flex-wrap gap-2"><Pill tone={merchant.subscription_state === "subscribed" ? "success" : merchant.subscription_state === "expired" ? "destructive" : "muted"}>{merchant.subscription_state === "subscribed" ? "مشترك" : merchant.subscription_state === "expired" ? "منتهي" : "غير مشترك"}</Pill><Pill tone={merchant.status === "active" ? "success" : merchant.status === "suspended" ? "destructive" : "warning"}>{merchant.status === "active" ? "نشاط فعال" : merchant.status === "suspended" ? "النشاط موقوف" : merchant.status === "trial" ? "تجريبي" : merchant.status}</Pill></div>
            <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
              <div className="flex items-center gap-2 text-muted-foreground"><CalendarDays className="size-4 shrink-0"/> التسجيل: {date(merchant.created_at)}</div>
              <div className="flex items-center gap-2 text-muted-foreground"><Users className="size-4 shrink-0"/> العملاء: <strong className="text-foreground">{merchant.customer_count}</strong></div>
              <div className="flex items-center gap-2 text-muted-foreground"><Clock3 className="size-4 shrink-0"/>{online ? "آخر ظهور: الآن" : "آخر ظهور: " + dateTime(merchant.last_seen_at)}</div>
              <div className="text-muted-foreground">مدة الاشتراك: <strong className="text-foreground">{duration(subscription?.starts_at ?? subscription?.trial_started_at, subscription?.ends_at ?? subscription?.trial_ends_at)}</strong></div>
              <div className="text-muted-foreground">انتهاء الاشتراك: <strong className="text-foreground">{date(subscription?.ends_at ?? subscription?.trial_ends_at)}</strong></div>
              <div className="text-muted-foreground">سعة الاشتراك: <strong className="text-foreground">{subscription?.customer_limit ? subscription.customer_limit + " عميل" : "—"}</strong></div>
            </div>
          </Link>
        </Card>;
      })}
    </div>}
    {more}
  </div>;
}
