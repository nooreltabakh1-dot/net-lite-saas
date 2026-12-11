import { useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowRight, ChevronLeft, ChevronRight, CreditCard, ExternalLink, RefreshCw, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { isPlatformOwner } from "@/lib/platform-access";
import { Card, EmptyState, ErrorBox, Loading, Pill } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/_authenticated/platform/payments")({
  beforeLoad: async () => { if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" }); },
  head: () => ({ meta: [{ title: "المدفوعات والإيرادات | إدارة المنصة" }] }),
  component: PlatformPayments,
});

const db = supabase as any;
const PAGE_SIZE = 25;
type PaymentFilter = "all" | "pending" | "approved" | "rejected";
const money = (value: number) => new Intl.NumberFormat("ar-EG", { maximumFractionDigits: 2 }).format(value) + " جنيه";
const date = (value?: string | null) => value ? new Date(value).toLocaleString("ar-EG") : "—";

function PlatformPayments() {
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<PaymentFilter>("all");
  const [search, setSearch] = useState("");
  const payments = useQuery({
    queryKey: ["platform-payment-ledger", page, filter, search],
    queryFn: async () => {
      const { data: ownerTenantId, error: ownerError } = await db.rpc("platform_owner_tenant_id");
      if (ownerError) throw ownerError;
      let tenantIds: string[] | null = null;
      if (search.trim()) {
        const term = search.trim().replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim();
        if (!term) return { rows: [], count: 0, tenants: [], methods: [] };
        let tenantQuery = db.from("tenants").select("id").or(`name.ilike.%${term}%,slug.ilike.%${term}%`);
        if (ownerTenantId) tenantQuery = tenantQuery.neq("id", ownerTenantId);
        const { data, error } = await tenantQuery.limit(100);
        if (error) throw error;
        tenantIds = (data ?? []).map((tenant: { id: string }) => tenant.id);
        if (!tenantIds.length) return { rows: [], count: 0, tenants: [], methods: [] };
      }
      let query = db.from("platform_subscription_requests")
        .select("id,tenant_id,request_type,amount,payment_method_id,transfer_from,is_bank_transfer,proof_path,status,admin_note,created_at,reviewed_at", { count: "exact" })
        .order("created_at", { ascending: false });
      if (filter !== "all") query = query.eq("status", filter);
      if (ownerTenantId) query = query.neq("tenant_id", ownerTenantId);
      if (tenantIds) query = query.in("tenant_id", tenantIds);
      const { data, error, count } = await query.range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
      if (error) throw error;
      const rows = data ?? [];
      const ids = [...new Set(rows.map((row: { tenant_id: string }) => row.tenant_id))];
      const methodIds = [...new Set(rows.map((row: { payment_method_id: string | null }) => row.payment_method_id).filter(Boolean))];
      const [tenantResult, methodResult] = await Promise.all([
        ids.length ? db.from("tenants").select("id,name,slug").in("id", ids) : Promise.resolve({ data: [], error: null }),
        methodIds.length ? db.from("platform_payment_methods").select("id,name").in("id", methodIds) : Promise.resolve({ data: [], error: null }),
      ]);
      if (tenantResult.error) throw tenantResult.error;
      if (methodResult.error) throw methodResult.error;
      return { rows, count: count ?? 0, tenants: tenantResult.data ?? [], methods: methodResult.data ?? [] };
    },
  });
  async function openProof(path: string) {
    const { data, error } = await supabase.storage.from("platform-subscription-proofs").createSignedUrl(path, 300);
    if (error || !data?.signedUrl) throw new Error("تعذر فتح إثبات الدفع");
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }
  if (payments.isLoading) return <Loading label="جارٍ تحميل سجل المدفوعات..." />;
  if (payments.error) return <ErrorBox error={payments.error} onRetry={() => void payments.refetch()} />;
  const result = payments.data;
  const tenantNames = new Map(result.tenants.map((tenant: any) => [tenant.id, tenant.name]));
  const tenantSlugs = new Map(result.tenants.map((tenant: any) => [tenant.id, tenant.slug]));
  const methodNames = new Map(result.methods.map((method: any) => [method.id, method.name]));
  const pages = Math.max(1, Math.ceil(result.count / PAGE_SIZE));
  const confirmedOnPage = result.rows.filter((row: any) => row.status === "approved").reduce((sum: number, row: any) => sum + Number(row.amount || 0), 0);
  return <div className="space-y-5" dir="rtl">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><Link to="/platform" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><ArrowRight className="size-3" /> الرئيسية</Link><h1 className="text-2xl font-bold">المدفوعات والإيرادات</h1><p className="mt-1 text-sm text-muted-foreground">متابعة طلبات الدفع والتحويلات المعتمدة والمرفوضة والمعلقة.</p></div>
      <Button variant="outline" size="icon" onClick={() => void payments.refetch()} aria-label="تحديث"><RefreshCw className="size-4" /></Button>
    </div>
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
      <Card><p className="text-xs text-muted-foreground">عدد النتائج المطابقة</p><p className="mt-1 text-2xl font-bold">{result.count}</p></Card>
      <Card><p className="text-xs text-muted-foreground">مدفوعات معتمدة في الصفحة</p><p className="mt-1 text-2xl font-bold">{result.rows.filter((row: any) => row.status === "approved").length}</p></Card>
      <Card className="col-span-2 md:col-span-1"><p className="text-xs text-muted-foreground">إجمالي المبالغ المعتمدة في الصفحة الحالية فقط</p><p className="mt-1 text-xl font-bold">{money(confirmedOnPage)}</p></Card>
    </div>
    <div className="flex flex-col gap-3 sm:flex-row">
      <div className="relative flex-1"><Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input className="pr-9" value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} placeholder="ابحث باسم التاجر أو رابطه" /></div>
      <select className="h-10 rounded-lg border bg-background px-3 text-sm" value={filter} onChange={event => { setFilter(event.target.value as PaymentFilter); setPage(0); }} aria-label="حالة الدفع">
        <option value="all">كل الحالات</option><option value="pending">معلقة</option><option value="approved">معتمدة</option><option value="rejected">مرفوضة</option>
      </select>
    </div>
    {result.rows.length === 0 ? <EmptyState title="لا توجد مدفوعات مطابقة" hint="جرّب تغيير البحث أو حالة الدفع." /> : <div className="space-y-3">
      {result.rows.map((row: any) => <Card key={row.id} className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><h2 className="font-bold">{tenantNames.get(row.tenant_id) ?? "تاجر"}</h2><p className="text-xs text-muted-foreground">{tenantSlugs.get(row.tenant_id) ?? ""} · {date(row.created_at)}</p></div>
          <Pill tone={row.status === "approved" ? "success" : row.status === "rejected" ? "destructive" : "warning"}>{row.status === "approved" ? "معتمدة" : row.status === "rejected" ? "مرفوضة" : "معلقة"}</Pill>
        </div>
        <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
          <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">قيمة الطلب</span><strong>{money(Number(row.amount || 0))}</strong></div>
          <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">نوع الطلب</span>{row.request_type === "renew" ? "تجديد" : row.request_type === "upgrade" ? "زيادة سعة" : "اشتراك جديد"}</div>
          <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">طريقة الدفع</span>{methodNames.get(row.payment_method_id) ?? (row.is_bank_transfer ? "تحويل بنكي" : "—")}</div>
          <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">رقم التحويل منه</span>{row.transfer_from || "—"}</div>
        </div>
        {row.admin_note && <p className="rounded-lg bg-muted/60 p-3 text-xs">ملاحظة الإدارة: {row.admin_note}</p>}
        {row.proof_path && <Button variant="outline" className="w-full sm:w-auto" onClick={() => void openProof(row.proof_path).catch(error => toast.error(error instanceof Error ? error.message : "تعذر فتح إثبات الدفع"))}><ExternalLink className="ms-2 size-4" /> عرض إثبات الدفع</Button>}
        <p className="text-[11px] text-muted-foreground">آخر مراجعة: {date(row.reviewed_at)}</p>
      </Card>)}
      <div className="flex items-center justify-between rounded-xl border p-3 text-sm">
        <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(value => Math.max(0, value - 1))}><ChevronRight className="ms-1 size-4" /> السابق</Button>
        <span className="text-muted-foreground">صفحة {page + 1} من {pages}</span>
        <Button size="sm" variant="outline" disabled={page + 1 >= pages} onClick={() => setPage(value => Math.min(pages - 1, value + 1))}>التالي <ChevronLeft className="me-1 size-4" /></Button>
      </div>
    </div>}
  </div>;
}

