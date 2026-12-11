import { useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowRight, Search, Store, Power, RefreshCw, ShieldCheck, ChevronLeft, ChevronRight } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { isPlatformOwner } from "@/lib/platform-access";
import { isTenantOnline } from "@/lib/tenant-presence";
import { Card, ErrorBox, Loading, EmptyState, Pill } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/_authenticated/platform/tenants")({
  beforeLoad: async () => { if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" }); },
  head: () => ({ meta: [{ title: "إدارة التجار | إدارة المنصة" }] }),
  component: PlatformTenants,
});

const PAGE_SIZE = 25;

function PlatformTenants() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const tenants = useQuery({ queryKey: ["platform-tenants", page, search], refetchInterval: 15_000, queryFn: async () => {
    const { data: ownerTenantId, error: ownerError } = await supabase.rpc("platform_owner_tenant_id");
    if (ownerError) throw ownerError;
    let query = supabase.from("tenants").select("id,name,slug,status,created_at,updated_at", { count: "exact" }).order("created_at", { ascending: false });
    if (ownerTenantId) query = query.neq("id", ownerTenantId);
    const term = search.trim().replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim();
    if (term) query = query.or(`name.ilike.%${term}%,slug.ilike.%${term}%`);
    const { data, error, count } = await query.range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
    if (error) throw error;

    const tenantIds = (data ?? []).map((tenant) => tenant.id);
    const { data: presence, error: presenceError } = tenantIds.length
      ? await (supabase as any).from("platform_tenant_presence").select("tenant_id,last_seen_at").in("tenant_id", tenantIds)
      : { data: [], error: null };
    if (presenceError) throw presenceError;
    const presenceByTenant = new Map((presence ?? []).map((item: { tenant_id: string; last_seen_at: string }) => [item.tenant_id, item.last_seen_at]));
    return { rows: (data ?? []).map((tenant) => ({ ...tenant, last_seen_at: presenceByTenant.get(tenant.id) ?? null })), count: count ?? 0 };
  }});
  const suspended = useQuery({ queryKey: ["platform-tenants-suspended-count"], queryFn: async () => {
    const { data: ownerTenantId, error: ownerError } = await supabase.rpc("platform_owner_tenant_id");
    if (ownerError) throw ownerError;
    let query = supabase.from("tenants").select("id", { count: "exact", head: true }).eq("status", "suspended");
    if (ownerTenantId) query = query.neq("id", ownerTenantId);
    const { count, error } = await query;
    if (error) throw error;
    return count ?? 0;
  }});
  const toggle = useMutation({
    mutationFn: async ({ id, next }: { id: string; next: "active" | "suspended" }) => {
      // Defense in depth: the platform owner's legacy tenant is not a merchant
      // and must never be changed through the merchant administration workflow.
      const { data: ownerTenantId, error: ownerError } = await supabase.rpc("platform_owner_tenant_id");
      if (ownerError) throw ownerError;
      if (ownerTenantId && ownerTenantId === id) {
        throw new Error("لا يمكن تغيير حالة حساب مالك المنصة من إدارة التجار.");
      }
      const { data, error } = await supabase.from("tenants").update({ status: next }).eq("id", id).select("id,status").single();
      if (error) throw error;
      if (!data || data.status !== next) throw new Error("لم يتم تأكيد تغيير حالة النشاط.");
      return data;
    },
    onSuccess: (data) => {
      toast.success(data.status === "active" ? "تم تفعيل النشاط." : "تم إيقاف النشاط.");
      void qc.invalidateQueries({ queryKey: ["platform-tenants"] });
      void qc.invalidateQueries({ queryKey: ["platform-dashboard-tenant-counts"] });
      void qc.invalidateQueries({ queryKey: ["platform-tenants-suspended-count"] });
      void qc.invalidateQueries({ queryKey: ["platform-memberships-count"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "تعذر تغيير حالة النشاط."),
  });
  if (tenants.isLoading || suspended.isLoading) return <Loading label="جارٍ تحميل الأنشطة..." />;
  if (tenants.error) return <ErrorBox error={tenants.error} onRetry={() => void tenants.refetch()} />;
  if (suspended.error) return <ErrorBox error={suspended.error} onRetry={() => void suspended.refetch()} />;
  const { rows, count } = tenants.data;
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  return <div className="space-y-5" dir="rtl">
    <div className="flex items-center justify-between gap-3"><div><Link to="/platform" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><ArrowRight className="size-3"/> الرجوع للنظرة العامة</Link><h1 className="text-2xl font-bold">إدارة التجار</h1><p className="mt-1 text-sm text-muted-foreground">إدارة حالة الأنشطة التجارية ومتابعة اتصال كل تاجر بالموقع لحظيًا تقريبًا.</p></div><Button variant="outline" size="icon" onClick={() => void tenants.refetch()} aria-label="تحديث"><RefreshCw className="size-4"/></Button></div>
    <div className="relative"><Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"/><Input className="pr-9" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}} placeholder="ابحث باسم النشاط أو رابطه"/></div>
    <div className="grid grid-cols-2 gap-3"><Card className="p-4"><p className="text-xs text-muted-foreground">نتائج البحث</p><p className="mt-1 text-2xl font-bold">{count}</p></Card><Card className="p-4"><p className="text-xs text-muted-foreground">الأنشطة الموقوفة</p><p className="mt-1 text-2xl font-bold">{suspended.data}</p></Card></div>
    {rows.length===0 ? <EmptyState title="لا توجد أنشطة مطابقة" hint="جرّب كلمة بحث مختلفة."/> : <div className="grid gap-3">{rows.map(t=>{
      const active=t.status==="active";
      const trial=t.status==="trial";
      // A fresh heartbeat is not enough after an activity is suspended or cancelled.
      const online=(active || trial) && isTenantOnline(t.last_seen_at);
      return <Card key={t.id} className="space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3"><div className="flex min-w-0 items-center gap-3"><span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Store className="size-5"/></span><div className="min-w-0"><h2 className="truncate font-bold">{t.name}</h2><p className="truncate text-xs text-muted-foreground" dir="ltr">{t.slug}</p></div></div><div className="flex flex-wrap items-center gap-2"><Pill tone={online?"success":"muted"}>{online?"متصل الآن":"غير متصل"}</Pill><Pill tone={active?"success":trial?"warning":"destructive"}>{active?"نشط":trial?"تجريبي":t.status==="suspended"?"موقوف":"ملغي"}</Pill></div></div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground"><span>تاريخ التسجيل: {new Date(t.created_at).toLocaleDateString("ar-EG")}</span><span>{t.last_seen_at?online?"آخر نشاط: منذ لحظات":"آخر ظهور: "+new Date(t.last_seen_at).toLocaleString("ar-EG"):"لم يسجل دخولًا منذ تفعيل المتابعة"}</span></div>
        <div className="flex flex-col gap-2 border-t pt-3 sm:flex-row sm:items-center sm:justify-between"><p className="flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="size-4"/> التغيير محمي بسياسة المالك في قاعدة البيانات.</p>
          {active || trial ? <Button variant="destructive" disabled={toggle.isPending} onClick={()=>{if(window.confirm("هل أنت متأكد من إيقاف هذا النشاط؟ ستظل بياناته محفوظة ويمكن إعادة تفعيله.")) toggle.mutate({id:t.id,next:"suspended"});}}><Power className="ms-1 size-4"/> إيقاف النشاط</Button> : <Button disabled={toggle.isPending || t.status==="cancelled"} onClick={()=>{if(window.confirm("تأكيد إعادة تفعيل هذا النشاط؟")) toggle.mutate({id:t.id,next:"active"});}}><Power className="ms-1 size-4"/> تفعيل النشاط</Button>}
        </div>
      </Card>;
    })}</div>}
    <div className="flex items-center justify-between rounded-xl border p-3 text-sm"><Button size="sm" variant="outline" disabled={page===0} onClick={()=>setPage(v=>Math.max(0,v-1))}><ChevronRight className="ms-1 size-4"/> السابق</Button><span className="text-muted-foreground">صفحة {page+1} من {pages}</span><Button size="sm" variant="outline" disabled={page+1>=pages} onClick={()=>setPage(v=>Math.min(pages-1,v+1))}>التالي <ChevronLeft className="me-1 size-4"/></Button></div>
  </div>;
}
