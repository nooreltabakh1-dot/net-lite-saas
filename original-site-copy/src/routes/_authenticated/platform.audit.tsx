import { useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Activity, ChevronLeft, ChevronRight, RefreshCw, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { isPlatformOwner } from "@/lib/platform-access";
import { Card, EmptyState, ErrorBox, Loading } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/_authenticated/platform/audit")({
  beforeLoad: async () => { if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" }); },
  head: () => ({ meta: [{ title: "سجل العمليات | إدارة المنصة" }] }),
  component: PlatformAudit,
});

const db = supabase as any;
const PAGE_SIZE = 25;
type ActionFilter = "all" | "INSERT" | "UPDATE" | "DELETE";
const actionLabels: Record<string, string> = { INSERT: "إضافة", UPDATE: "تعديل", DELETE: "حذف" };
const tableLabels: Record<string, string> = {
  tenants: "التجار",
  tenant_memberships: "عضويات التجار",
  tenant_applications: "طلبات الانضمام",
  platform_subscriptions: "اشتراكات المنصة",
  platform_subscription_requests: "طلبات الاشتراك",
  platform_payment_methods: "طرق الدفع",
  merchant_issue_reports: "بلاغات الدعم",
};

function PlatformAudit() {
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<ActionFilter>("all");
  const [search, setSearch] = useState("");
  const audit = useQuery({
    queryKey: ["platform-audit-log", page, filter, search],
    queryFn: async () => {
      let query = db.from("platform_audit_log")
        .select("id,actor_user_id,action,entity_table,entity_id,old_status,new_status,created_at", { count: "exact" })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });
      if (filter !== "all") query = query.eq("action", filter);
      if (search.trim()) {
        const term = search.trim().replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim();
        if (term && /^[0-9a-f-]{36}$/i.test(term)) {
          query = query.or(`actor_user_id.eq.${term},entity_id.eq.${term}`);
        } else if (term) {
          query = query.or(`entity_table.ilike.%${term}%,entity_id.ilike.%${term}%`);
        }
      }
      const { data, error, count } = await query.range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
      if (error) throw error;
      return { rows: data ?? [], count: count ?? 0 };
    },
  });

  if (audit.isLoading) return <Loading label="جارٍ تحميل سجل العمليات..." />;
  if (audit.error) return <ErrorBox error={audit.error} onRetry={() => void audit.refetch()} />;
  const result = audit.data;
  const pages = Math.max(1, Math.ceil(result.count / PAGE_SIZE));

  return <div className="space-y-5" dir="rtl">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <Link to="/platform" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><ArrowRight className="size-3" /> الرئيسية</Link>
        <h1 className="text-2xl font-bold">سجل عمليات المنصة</h1>
        <p className="mt-1 text-sm text-muted-foreground">سجل غير قابل للتعديل من واجهة التطبيق، يسجل عمليات المالك على بيانات إدارة المنصة دون نسخ بيانات العملاء أو محتوى السجلات.</p>
      </div>
      <Button variant="outline" size="icon" onClick={() => void audit.refetch()} aria-label="تحديث"><RefreshCw className="size-4" /></Button>
    </div>
    <div className="grid grid-cols-2 gap-3">
      <Card><p className="text-xs text-muted-foreground">إجمالي العمليات المسجلة</p><p className="mt-1 text-2xl font-bold">{result.count.toLocaleString("ar-EG-u-nu-latn")}</p></Card>
      <Card><p className="text-xs text-muted-foreground">الصفحة الحالية</p><p className="mt-1 text-2xl font-bold">{page + 1} / {pages}</p></Card>
    </div>
    <div className="flex flex-col gap-3 sm:flex-row">
      <div className="relative flex-1"><Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input className="pr-9" value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} placeholder="ابحث بنوع السجل أو معرّف السجل" /></div>
      <select className="h-10 rounded-lg border bg-background px-3 text-sm" value={filter} onChange={event => { setFilter(event.target.value as ActionFilter); setPage(0); }} aria-label="نوع العملية">
        <option value="all">كل العمليات</option><option value="INSERT">إضافة</option><option value="UPDATE">تعديل</option><option value="DELETE">حذف</option>
      </select>
    </div>
    {!result.rows.length ? <EmptyState title="لا توجد عمليات مسجلة بعد" hint="ستظهر هنا تغييرات المالك على أقسام إدارة المنصة بعد تطبيق ترحيل سجل العمليات." /> : <div className="space-y-3">
      {result.rows.map((row: any) => <Card key={row.id} className="space-y-2 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold">{actionLabels[row.action] ?? row.action} · {tableLabels[row.entity_table] ?? row.entity_table}</div>
          <span className="text-xs text-muted-foreground">{new Date(row.created_at).toLocaleString("ar-EG-u-nu-latn")}</span>
        </div>
        <div className="grid gap-2 text-xs sm:grid-cols-2">
          <p className="break-all text-muted-foreground">معرّف السجل: <span className="font-mono text-foreground">{row.entity_id ?? "—"}</span></p>
          <p className="break-all text-muted-foreground">منفذ العملية: <span className="font-mono text-foreground">{row.actor_user_id ?? "—"}</span></p>
        </div>
        {(row.old_status !== null || row.new_status !== null) && <p className="text-xs text-muted-foreground">قبل: {row.old_status ?? "—"} · بعد: {row.new_status ?? "—"}</p>}
      </Card>)}
      <div className="flex items-center justify-between rounded-xl border p-3 text-sm">
        <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(value => Math.max(0, value - 1))}><ChevronRight className="ms-1 size-4" /> السابق</Button>
        <span className="text-muted-foreground">صفحة {page + 1} من {pages}</span>
        <Button size="sm" variant="outline" disabled={page + 1 >= pages} onClick={() => setPage(value => Math.min(pages - 1, value + 1))}>التالي <ChevronLeft className="me-1 size-4" /></Button>
      </div>
    </div>}
  </div>;
}
