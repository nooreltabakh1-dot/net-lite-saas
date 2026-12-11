import { useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ChevronLeft, ChevronRight, MessageCircle, RefreshCw, Search, Smartphone } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { isPlatformOwner } from "@/lib/platform-access";
import { Card, EmptyState, ErrorBox, Loading } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/_authenticated/platform/whatsapp")({
  beforeLoad: async () => { if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" }); },
  head: () => ({ meta: [{ title: "إدارة واتساب | إدارة المنصة" }] }),
  component: PlatformWhatsApp,
});
const db = supabase as any;
const PAGE_SIZE = 20;
type Filter = "all" | "connected" | "disconnected" | "qr_pending" | "created" | "failed";
const labels: Record<string, string> = { connected: "متصل", disconnected: "غير متصل", qr_pending: "في انتظار QR", created: "تم الإنشاء", failed: "فشل الاتصال" };
const styles: Record<string, string> = {
  connected: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  disconnected: "bg-muted text-muted-foreground",
  qr_pending: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  created: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  failed: "bg-destructive/10 text-destructive",
};
function PlatformWhatsApp() {
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const query = useQuery({
    queryKey: ["platform-whatsapp-sessions", page, filter, search],
    queryFn: async () => {
      const { data: ownerTenantId, error: ownerError } = await db.rpc("platform_owner_tenant_id");
      if (ownerError) throw ownerError;
      let tenantIds: string[] | null = null;
      if (search.trim()) {
        const term = search.trim().replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim();
        if (!term) return { rows: [], count: 0, tenants: [], total: 0, connected: 0 };
        let foundQuery = db.from("tenants").select("id").or(`name.ilike.%${term}%,slug.ilike.%${term}%`).limit(100);
        if (ownerTenantId) foundQuery = foundQuery.neq("id", ownerTenantId);
        const found = await foundQuery;
        if (found.error) throw found.error;
        tenantIds = (found.data ?? []).map((row: { id: string }) => row.id);
        if (!tenantIds.length) return { rows: [], count: 0, tenants: [], total: 0, connected: 0 };
      }
      let rowsQuery = db.from("tenant_whatsapp_sessions").select("tenant_id,connection_status,connected_phone,connected_name,last_connected_at,updated_at", { count: "exact" }).order("updated_at", { ascending: false });
      if (filter !== "all") rowsQuery = rowsQuery.eq("connection_status", filter);
      if (ownerTenantId) rowsQuery = rowsQuery.neq("tenant_id", ownerTenantId);
      if (tenantIds) rowsQuery = rowsQuery.in("tenant_id", tenantIds);
      let totalQuery = db.from("tenant_whatsapp_sessions").select("tenant_id", { count: "exact", head: true });
      let connectedQuery = db.from("tenant_whatsapp_sessions").select("tenant_id", { count: "exact", head: true }).eq("connection_status", "connected");
      if (ownerTenantId) {
        totalQuery = totalQuery.neq("tenant_id", ownerTenantId);
        connectedQuery = connectedQuery.neq("tenant_id", ownerTenantId);
      }
      const [rows, total, connected] = await Promise.all([rowsQuery.range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1), totalQuery, connectedQuery]);
      if (rows.error) throw rows.error;
      if (total.error) throw total.error;
      if (connected.error) throw connected.error;
      const ids = [...new Set((rows.data ?? []).map((row: { tenant_id: string }) => row.tenant_id))];
      const tenantResult = ids.length ? await db.from("tenants").select("id,name,slug").in("id", ids) : { data: [], error: null };
      if (tenantResult.error) throw tenantResult.error;
      return { rows: rows.data ?? [], count: rows.count ?? 0, tenants: tenantResult.data ?? [], total: total.count ?? 0, connected: connected.count ?? 0 };
    },
  });
  if (query.isLoading) return <Loading label="جارٍ تحميل حالات اتصال واتساب..." />;
  if (query.error) return <ErrorBox error={query.error} onRetry={() => void query.refetch()} />;
  const data = query.data;
  const tenants = new Map(data.tenants.map((row: any) => [row.id, row]));
  const pages = Math.max(1, Math.ceil(data.count / PAGE_SIZE));
  return <div className="space-y-5" dir="rtl">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><Link to="/platform" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><ArrowRight className="size-3" /> الرئيسية</Link><h1 className="text-2xl font-bold">إدارة واتساب للتجار</h1><p className="mt-1 text-sm text-muted-foreground">متابعة حالة الاتصال وأرقام واتساب المرتبطة بكل نشاط. العرض للمالك فقط، دون معرّفات الجلسات أو أسرار الربط أو محتوى الرسائل.</p></div>
      <Button variant="outline" size="icon" onClick={() => void query.refetch()} aria-label="تحديث"><RefreshCw className="size-4" /></Button>
    </div>
    <div className="grid grid-cols-2 gap-3"><Card className="p-4"><p className="text-xs text-muted-foreground">إجمالي الجلسات</p><p className="mt-1 text-2xl font-bold">{data.total.toLocaleString("ar-EG")}</p></Card><Card className="p-4"><p className="text-xs text-muted-foreground">الجلسات المتصلة</p><p className="mt-1 text-2xl font-bold">{data.connected.toLocaleString("ar-EG")}</p></Card></div>
    <div className="flex flex-col gap-3 sm:flex-row">
      <div className="relative flex-1"><Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input className="pr-9" value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} placeholder="ابحث باسم التاجر أو رابطه" /></div>
      <select className="h-10 rounded-lg border bg-background px-3 text-sm" value={filter} onChange={event => { setFilter(event.target.value as Filter); setPage(0); }} aria-label="حالة الاتصال"><option value="all">كل الحالات</option><option value="connected">متصل</option><option value="disconnected">غير متصل</option><option value="qr_pending">في انتظار QR</option><option value="created">تم الإنشاء</option><option value="failed">فشل الاتصال</option></select>
    </div>
    {!data.rows.length ? <EmptyState title="لا توجد جلسات واتساب مطابقة" hint="ستظهر هنا الجلسات التي تم إنشاؤها للتجار." /> : <div className="space-y-3">
      {data.rows.map((row: any) => { const tenant = tenants.get(row.tenant_id); return <Card key={row.tenant_id} className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2"><div className="flex min-w-0 items-center gap-3"><span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><MessageCircle className="size-5" /></span><div className="min-w-0"><h2 className="truncate font-bold">{tenant?.name ?? "تاجر"}</h2><p className="truncate text-xs text-muted-foreground">{tenant?.slug ?? ""}</p></div></div><span className={`rounded-full px-3 py-1 text-xs font-semibold ${styles[row.connection_status] ?? "bg-muted text-muted-foreground"}`}>{labels[row.connection_status] ?? row.connection_status}</span></div>
        <div className="grid gap-3 text-sm sm:grid-cols-2"><div className="flex items-center gap-2"><Smartphone className="size-4 text-muted-foreground" /><span>{row.connected_phone || "لم يتم تسجيل رقم متصل"}</span></div><div><span className="text-xs text-muted-foreground">اسم الحساب: </span>{row.connected_name || "—"}</div></div>
        <div className="flex flex-wrap justify-between gap-2 border-t pt-3 text-xs text-muted-foreground"><span>آخر اتصال ناجح: {row.last_connected_at ? new Date(row.last_connected_at).toLocaleString("ar-EG") : "لا يوجد"}</span><span>آخر تحديث: {new Date(row.updated_at).toLocaleString("ar-EG")}</span></div>
      </Card>; })}
      <div className="flex items-center justify-between rounded-xl border p-3 text-sm"><Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(value => Math.max(0, value - 1))}><ChevronRight className="ms-1 size-4" /> السابق</Button><span className="text-muted-foreground">صفحة {page + 1} من {pages}</span><Button size="sm" variant="outline" disabled={page + 1 >= pages} onClick={() => setPage(value => Math.min(pages - 1, value + 1))}>التالي <ChevronLeft className="me-1 size-4" /></Button></div>
    </div>}
  </div>;
}
