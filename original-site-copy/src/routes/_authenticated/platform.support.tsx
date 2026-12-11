import { useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowRight, Bug, CheckCircle2, ChevronLeft, ChevronRight, Clock3, RefreshCw, Search, RotateCcw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { isPlatformOwner } from "@/lib/platform-access";
import { Card, EmptyState, ErrorBox, Loading, Pill } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/_authenticated/platform/support")({
  beforeLoad: async () => { if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" }); },
  head: () => ({ meta: [{ title: "الدعم الفني | إدارة المنصة" }] }),
  component: PlatformSupport,
});

const db = supabase as any;
const PAGE_SIZE = 20;
type StatusFilter = "all" | "open" | "in_progress" | "resolved";
const statusLabel: Record<string, string> = { open: "مفتوح", in_progress: "قيد المتابعة", resolved: "تم الحل" };

function PlatformSupport() {
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const queryClient = useQueryClient();
  const reports = useQuery({
    queryKey: ["platform-support-reports", page, filter, search],
    queryFn: async () => {
      const { data: ownerTenantId, error: ownerError } = await db.rpc("platform_owner_tenant_id");
      if (ownerError) throw ownerError;
      let tenantIds: string[] | null = null;
      if (search.trim()) {
        const term = search.trim().replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim();
        if (!term) return { rows: [], count: 0, tenants: [] };
        let tenantQuery = db.from("tenants").select("id").or(`name.ilike.%${term}%,slug.ilike.%${term}%`);
        if (ownerTenantId) tenantQuery = tenantQuery.neq("id", ownerTenantId);
        const { data, error } = await tenantQuery.limit(100);
        if (error) throw error;
        tenantIds = (data ?? []).map((tenant: { id: string }) => tenant.id);
        if (!tenantIds.length) return { rows: [], count: 0, tenants: [] };
      }
      let query = db.from("merchant_issue_reports")
        .select("id,tenant_id,submitted_by,issue_description,issue_location,status,created_at", { count: "exact" })
        .order("created_at", { ascending: false });
      if (filter !== "all") query = query.eq("status", filter);
      if (ownerTenantId) query = query.neq("tenant_id", ownerTenantId);
      if (tenantIds) query = query.in("tenant_id", tenantIds);
      const { data, error, count } = await query.range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
      if (error) throw error;
      const ids = [...new Set((data ?? []).map((row: { tenant_id: string }) => row.tenant_id))];
      const tenantResult = ids.length
        ? await db.from("tenants").select("id,name,slug").in("id", ids)
        : { data: [], error: null };
      if (tenantResult.error) throw tenantResult.error;
      return { rows: data ?? [], count: count ?? 0, tenants: tenantResult.data ?? [] };
    },
  });
  const updateStatus = useMutation({
    mutationFn: async ({ id, currentStatus, nextStatus }: { id: string; currentStatus: string; nextStatus: string }) => {
      const { data, error } = await db.from("merchant_issue_reports")
        .update({ status: nextStatus })
        .eq("id", id)
        .eq("status", currentStatus)
        .select("id,status")
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("تم تحديث البلاغ بالفعل أو لم يعد بالحالة نفسها. حدّث القائمة وحاول مرة أخرى.");
      return data;
    },
    onSuccess: async () => {
      toast.success("تم تحديث حالة البلاغ.");
      await queryClient.invalidateQueries({ queryKey: ["platform-support-reports"] });
      await queryClient.invalidateQueries({ queryKey: ["platform-owner-reports"] });
      await queryClient.invalidateQueries({ queryKey: ["platform-dashboard-support"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر تحديث حالة البلاغ."),
  });

  if (reports.isLoading) return <Loading label="جارٍ تحميل بلاغات الدعم..." />;
  if (reports.error) return <ErrorBox error={reports.error} onRetry={() => void reports.refetch()} />;
  const result = reports.data;
  const tenants = new Map(result.tenants.map((tenant: any) => [tenant.id, tenant]));
  const pages = Math.max(1, Math.ceil(result.count / PAGE_SIZE));
  return <div className="space-y-5" dir="rtl">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><Link to="/platform" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><ArrowRight className="size-3" /> الرئيسية</Link><h1 className="text-2xl font-bold">الدعم الفني وبلاغات التجار</h1><p className="mt-1 text-sm text-muted-foreground">متابعة بلاغات التجار وتحديث حالتها من حساب مالك المنصة فقط. يتم تسجيل تغييرات الحالة في سجل عمليات المنصة بعد تفعيل ترحيل سجل العمليات.</p></div>
      <Button variant="outline" size="icon" onClick={() => void reports.refetch()} aria-label="تحديث"><RefreshCw className="size-4" /></Button>
    </div>
    <div className="grid grid-cols-2 gap-3"><Card className="p-4"><p className="text-xs text-muted-foreground">عدد البلاغات المطابقة</p><p className="mt-1 text-2xl font-bold">{result.count}</p></Card><Card className="p-4"><p className="text-xs text-muted-foreground">الصفحة الحالية</p><p className="mt-1 text-2xl font-bold">{page + 1} / {pages}</p></Card></div>
    <div className="flex flex-col gap-3 sm:flex-row">
      <div className="relative flex-1"><Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input className="pr-9" value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} placeholder="ابحث باسم التاجر أو رابطه" /></div>
      <select className="h-10 rounded-lg border bg-background px-3 text-sm" value={filter} onChange={event => { setFilter(event.target.value as StatusFilter); setPage(0); }} aria-label="حالة البلاغ">
        <option value="all">كل الحالات</option><option value="open">مفتوح</option><option value="in_progress">قيد المتابعة</option><option value="resolved">تم الحل</option>
      </select>
    </div>
    {!result.rows.length ? <EmptyState title="لا توجد بلاغات مطابقة" hint="ستظهر بلاغات التجار هنا عند إرسالها." /> : <div className="space-y-3">
      {result.rows.map((row: any) => {
        const tenant = tenants.get(row.tenant_id);
        const nextStatus = row.status === "open" ? "in_progress" : row.status === "in_progress" ? "resolved" : "open";
        const actionLabel = row.status === "open" ? "بدء المتابعة" : row.status === "in_progress" ? "تحديد كمحلول" : "إعادة فتح البلاغ";
        const ActionIcon = row.status === "open" ? Clock3 : row.status === "in_progress" ? CheckCircle2 : RotateCcw;
        return <Card key={row.id} className="space-y-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-bold">{tenant?.name ?? "تاجر"}</h2><p className="text-xs text-muted-foreground">{tenant?.slug ?? ""} · {new Date(row.created_at).toLocaleString("ar-EG")}</p></div><Pill tone={row.status === "resolved" ? "success" : row.status === "in_progress" ? "warning" : "destructive"}>{statusLabel[row.status] ?? row.status}</Pill></div>
          <div className="rounded-lg bg-muted/60 p-3"><p className="mb-1 text-xs font-semibold text-muted-foreground">وصف المشكلة</p><p className="whitespace-pre-wrap text-sm leading-6">{row.issue_description}</p></div>
          <div className="rounded-lg bg-muted/60 p-3"><p className="mb-1 text-xs font-semibold text-muted-foreground">مكان ظهور المشكلة</p><p className="whitespace-pre-wrap text-sm">{row.issue_location}</p></div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3"><p className="text-[11px] text-muted-foreground">رقم البلاغ: {row.id}</p><Button size="sm" variant={row.status === "resolved" ? "outline" : "default"} disabled={updateStatus.isPending} onClick={() => updateStatus.mutate({ id: row.id, currentStatus: row.status, nextStatus })}><ActionIcon className="ms-1 size-4" />{actionLabel}</Button></div>
        </Card>;
      })}
      <div className="flex items-center justify-between rounded-xl border p-3 text-sm">
        <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(value => Math.max(0, value - 1))}><ChevronRight className="ms-1 size-4" /> السابق</Button>
        <span className="text-muted-foreground">صفحة {page + 1} من {pages}</span>
        <Button size="sm" variant="outline" disabled={page + 1 >= pages} onClick={() => setPage(value => Math.min(pages - 1, value + 1))}>التالي <ChevronLeft className="me-1 size-4" /></Button>
      </div>
    </div>}
  </div>;
}
