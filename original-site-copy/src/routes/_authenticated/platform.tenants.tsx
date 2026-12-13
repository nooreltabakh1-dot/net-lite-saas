import { useMemo, useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Search, Store, RefreshCw, ChevronLeft, ChevronRight, Users, CalendarDays, Clock3 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getPlatformExcludedTenantIds, isPlatformOwner } from "@/lib/platform-access";
import { isMerchantOnline } from "@/lib/tenant-presence";
import { getPlatformMerchantDirectoryNames } from "@/lib/platform-merchant.functions";
import { Card, ErrorBox, Loading, EmptyState, Pill } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/_authenticated/platform/tenants")({
  beforeLoad: async () => { if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" }); },
  head: () => ({ meta: [{ title: "إدارة التجار | إدارة المنصة" }] }),
  component: PlatformTenants,
});

const PAGE_SIZE = 25;
type MerchantTab = "all" | "subscribed" | "unsubscribed" | "expired";
const date = (value?: string | null) => value ? new Date(value).toLocaleDateString("ar-EG") : "—";
const dateTime = (value?: string | null) => value ? new Date(value).toLocaleString("ar-EG") : "—";
const duration = (start?: string | null, end?: string | null) => start && end
  ? Math.max(0, Math.ceil((new Date(end).getTime() - new Date(start).getTime()) / 86_400_000)) + " يوم"
  : "—";

function PlatformTenants() {
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<MerchantTab>("all");
  const [page, setPage] = useState(0);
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
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const visible = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  if (merchants.isLoading) return <Loading label="جارٍ تحميل بيانات التجار..." />;
  if (merchants.error) return <ErrorBox error={merchants.error} onRetry={() => void merchants.refetch()} />;

  return <div className="space-y-4" dir="rtl">
    <div className="flex items-center justify-between gap-3">
      <div><Link to="/platform" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><ArrowRight className="size-3"/> الرئيسية</Link><h1 className="text-2xl font-bold">إدارة التجار</h1></div>
      <Button variant="outline" size="icon" onClick={() => void merchants.refetch()} aria-label="تحديث"><RefreshCw className="size-4"/></Button>
    </div>
    <div className="relative"><Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"/><Input className="pr-9" value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} placeholder="ابحث باسم النشاط أو رابطه"/></div>
    <Card className="flex items-center justify-between gap-3 p-4">
      <span className="text-sm text-muted-foreground">إجمالي عدد التجار الكلي</span>
      <strong className="text-2xl tabular-nums">{counts.all.toLocaleString("ar-EG")}</strong>
    </Card>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {([
        ["all", "الكل"],
        ["subscribed", "التجار المشتركين"],
        ["unsubscribed", "التجار غير المشتركين"],
        ["expired", "منتهية اشتراكاتهم"],
      ] as const).map(([key, label]) => (
        <Button key={key} size="sm" variant={tab === key ? "default" : "outline"} className="h-auto min-h-11 justify-between whitespace-normal px-3 py-2" onClick={() => { setTab(key); setPage(0); }}>
          <span>{label}</span><span className="rounded-full bg-background/20 px-2 py-0.5 text-xs tabular-nums">{counts[key].toLocaleString("ar-EG")}</span>
        </Button>
      ))}
    </div>
    {!visible.length ? <EmptyState title="لا يوجد تجار في هذا القسم" hint={search ? "جرّب كلمة بحث مختلفة." : "سيظهر التجار هنا حسب حالة اشتراكهم."}/> : <div className="grid gap-3 md:grid-cols-2">
      {visible.map((merchant: any) => {
        const subscription = merchant.subscription;
        const online = merchant.online;
        return <Link key={merchant.id} to="/platform/tenants/$tenantId" params={{ tenantId: merchant.id }} className="block rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Card className="h-full space-y-3 p-4 transition-colors hover:border-primary/50">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3"><span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Store className="size-5"/></span><div className="min-w-0"><h2 className="truncate font-bold">{merchant.business_name}</h2><p className="truncate text-xs text-muted-foreground" dir="ltr">{merchant.slug}</p></div></div>
              <Pill tone={online ? "success" : "muted"}>{online ? "متصل" : "غير متصل"}</Pill>
            </div>
            <div className="flex flex-wrap gap-2"><Pill tone={merchant.subscription_state === "subscribed" ? "success" : merchant.subscription_state === "expired" ? "destructive" : "muted"}>{merchant.subscription_state === "subscribed" ? "مشترك" : merchant.subscription_state === "expired" ? "منتهي" : "غير مشترك"}</Pill><Pill tone={merchant.status === "active" ? "success" : merchant.status === "suspended" ? "destructive" : "warning"}>{merchant.status === "active" ? "نشاط فعال" : merchant.status === "suspended" ? "النشاط موقوف" : merchant.status === "trial" ? "تجريبي" : merchant.status}</Pill></div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="flex items-center gap-2 text-muted-foreground"><CalendarDays className="size-4 shrink-0"/> التسجيل: {date(merchant.created_at)}</div>
              <div className="flex items-center gap-2 text-muted-foreground"><Users className="size-4 shrink-0"/> العملاء: <strong className="text-foreground">{merchant.customer_count}</strong></div>
              <div className="flex items-center gap-2 text-muted-foreground"><Clock3 className="size-4 shrink-0"/>{online ? "آخر ظهور: الآن" : "آخر ظهور: " + dateTime(merchant.last_seen_at)}</div>
              <div className="text-muted-foreground">مدة الاشتراك: <strong className="text-foreground">{duration(subscription?.starts_at ?? subscription?.trial_started_at, subscription?.ends_at ?? subscription?.trial_ends_at)}</strong></div>
              <div className="text-muted-foreground">انتهاء الاشتراك: <strong className="text-foreground">{date(subscription?.ends_at ?? subscription?.trial_ends_at)}</strong></div>
              <div className="text-muted-foreground">سعة الاشتراك: <strong className="text-foreground">{subscription?.customer_limit ? subscription.customer_limit + " عميل" : "—"}</strong></div>
            </div>
            <div className="border-t pt-3 text-xs text-primary">عرض تفاصيل التاجر ←</div>
          </Card>
        </Link>;
      })}
    </div>}
    <div className="flex items-center justify-between rounded-xl border p-3 text-sm">
      <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(value => Math.max(0, value - 1))}><ChevronRight className="ms-1 size-4"/> السابق</Button>
      <span className="text-muted-foreground">صفحة {page + 1} من {pages} · {rows.length.toLocaleString("ar-EG")} تاجر</span>
      <Button size="sm" variant="outline" disabled={page + 1 >= pages} onClick={() => setPage(value => Math.min(pages - 1, value + 1))}>التالي <ChevronLeft className="me-1 size-4"/></Button>
    </div>
  </div>;
}
