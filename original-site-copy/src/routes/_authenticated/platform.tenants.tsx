import { useMemo, useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowRight, Search, Store, Power, RefreshCw, ShieldCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { isPlatformOwner } from "@/lib/platform-access";
import { Card, ErrorBox, Loading, EmptyState, Pill } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/_authenticated/platform/tenants")({
  beforeLoad: async () => { if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" }); },
  head: () => ({ meta: [{ title: "إدارة التجار | إدارة المنصة" }] }),
  component: PlatformTenants,
});

function PlatformTenants() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const tenants = useQuery({ queryKey: ["platform-tenants"], queryFn: async () => {
    const { data, error } = await supabase.from("tenants").select("id,name,slug,status,created_at,updated_at").order("created_at", { ascending: false });
    if (error) throw error; return data ?? [];
  }});
  const toggle = useMutation({
    mutationFn: async ({ id, next }: { id: string; next: "active" | "suspended" }) => {
      const { data, error } = await supabase.from("tenants").update({ status: next }).eq("id", id).select("id,status").single();
      if (error) throw error;
      if (!data || data.status !== next) throw new Error("لم يتم تأكيد تغيير حالة النشاط.");
      return data;
    },
    onSuccess: (data) => {
      toast.success(data.status === "active" ? "تم تفعيل النشاط ويمكنه استخدام الموقع." : "تم إيقاف النشاط ومنع حساباته من استخدام الموقع.");
      void qc.invalidateQueries({ queryKey: ["platform-tenants"] });
      void qc.invalidateQueries({ queryKey: ["platform-memberships-count"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "تعذر تغيير حالة النشاط."),
  });
  const visible = useMemo(() => (tenants.data ?? []).filter(t => [t.name,t.slug].some(v => v.toLowerCase().includes(search.trim().toLowerCase()))), [tenants.data,search]);
  if (tenants.isLoading) return <Loading label="جارٍ تحميل الأنشطة..." />;
  if (tenants.error) return <ErrorBox error={tenants.error} onRetry={() => void tenants.refetch()} />;
  return <div className="space-y-5" dir="rtl">
    <div className="flex items-center justify-between gap-3"><div><Link to="/platform" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><ArrowRight className="size-3"/> الرجوع للنظرة العامة</Link><h1 className="text-2xl font-bold">إدارة التجار</h1><p className="mt-1 text-sm text-muted-foreground">فعّل النشاط أو أوقفه. الإيقاف يمنع جميع أعضاء النشاط من استخدام بيانات الموقع.</p></div><Button variant="outline" size="icon" onClick={() => void tenants.refetch()} aria-label="تحديث"><RefreshCw className="size-4"/></Button></div>
    <div className="relative"><Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"/><Input className="pr-9" value={search} onChange={e=>setSearch(e.target.value)} placeholder="ابحث باسم النشاط أو رابطه"/></div>
    <div className="grid grid-cols-2 gap-3"><Card className="p-4"><p className="text-xs text-muted-foreground">كل الأنشطة</p><p className="mt-1 text-2xl font-bold">{tenants.data.length}</p></Card><Card className="p-4"><p className="text-xs text-muted-foreground">الموقوفة</p><p className="mt-1 text-2xl font-bold">{tenants.data.filter(t=>t.status==="suspended").length}</p></Card></div>
    {visible.length===0 ? <EmptyState title="لا توجد أنشطة مطابقة" hint="جرّب كلمة بحث مختلفة."/> : <div className="grid gap-3">{visible.map(t=>{
      const active=t.status==="active";
      const trial=t.status==="trial";
      return <Card key={t.id} className="space-y-3 p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3"><div className="flex min-w-0 items-center gap-3"><span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Store className="size-5"/></span><div className="min-w-0"><h2 className="truncate font-bold">{t.name}</h2><p className="truncate text-xs text-muted-foreground" dir="ltr">{t.slug}</p></div></div><Pill tone={active?"success":trial?"warning":"destructive"}>{active?"نشط":trial?"تجريبي":t.status==="suspended"?"موقوف":"ملغي"}</Pill></div>
        <p className="text-xs text-muted-foreground">تاريخ التسجيل: {new Date(t.created_at).toLocaleDateString("ar-EG")}</p>
        <div className="flex flex-col gap-2 border-t pt-3 sm:flex-row sm:items-center sm:justify-between"><p className="flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="size-4"/> صلاحيات الإيقاف تُطبق من قاعدة البيانات أيضًا.</p>
          {active || trial ? <Button variant="destructive" disabled={toggle.isPending} onClick={()=>{if(window.confirm("هل أنت متأكد من إيقاف هذا النشاط؟ سيتم منع جميع أعضائه من استخدام الموقع حتى إعادة تفعيله.")) toggle.mutate({id:t.id,next:"suspended"});}}><Power className="ms-1 size-4"/> إيقاف النشاط</Button> : <Button disabled={toggle.isPending || t.status==="cancelled"} onClick={()=>{if(window.confirm("تأكيد إعادة تفعيل هذا النشاط والسماح لأعضائه باستخدام الموقع؟")) toggle.mutate({id:t.id,next:"active"});}}><Power className="ms-1 size-4"/> تفعيل النشاط</Button>}
        </div>
      </Card>;
    })}</div>}
  </div>;
}
