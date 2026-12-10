import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Building2, Users, ClipboardList, CheckCircle2, Clock3, ArrowLeft, Bot, ShieldCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Card, ErrorBox, Loading, PageHeader, Num } from "@/components/app/common";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/platform")({
  head: () => ({ meta: [{ title: "إدارة المنصة | Net Lite" }, { name: "description", content: "لوحة مالك منصة Net Lite وإدارة التجار وطلبات الانضمام." }] }),
  component: PlatformDashboard,
});

function PlatformDashboard() {
  const queryClient = useQueryClient();
  const reviewApplication = useMutation({
    mutationFn: async ({ applicationId, action }: { applicationId: string; action: "approve" | "reject" }) => {
      if (action === "approve") {
        const { data, error } = await supabase.functions.invoke("approve-tenant-application", { body: { applicationId } });
        if (error) throw error;
        if (data?.error) throw new Error(data.error);
        return data;
      }
      const { error } = await supabase.from("tenant_applications").update({ status: "rejected", reviewed_at: new Date().toISOString() }).eq("id", applicationId).eq("status", "pending");
      if (error) throw error;
      return { success: true };
    },
    onSuccess: (_, variables) => {
      toast.success(variables.action === "approve" ? "تم قبول الطلب وإرسال الدعوة." : "تم رفض الطلب.");
      void queryClient.invalidateQueries({ queryKey: ["platform-applications"] });
      void queryClient.invalidateQueries({ queryKey: ["platform-tenants"] });
      void queryClient.invalidateQueries({ queryKey: ["platform-memberships-count"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر تنفيذ الإجراء."),
  });
  const tenants = useQuery({
    queryKey: ["platform-tenants"],
    queryFn: async () => {
      const { data, error } = await supabase.from("tenants").select("id,name,slug,status,created_at").order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
  const applications = useQuery({
    queryKey: ["platform-applications"],
    queryFn: async () => {
      const { data, error } = await supabase.from("tenant_applications").select("id,business_name,contact_name,email,phone,notes,status,created_at").order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
  const memberships = useQuery({
    queryKey: ["platform-memberships-count"],
    queryFn: async () => {
      const { count, error } = await supabase.from("tenant_memberships").select("id", { count: "exact", head: true });
      if (error) throw error;
      return count ?? 0;
    },
  });
  if (tenants.isLoading || applications.isLoading || memberships.isLoading) return <Loading />;
  if (tenants.error) return <ErrorBox error={tenants.error} onRetry={() => void tenants.refetch()} />;
  if (applications.error) return <ErrorBox error={applications.error} onRetry={() => void applications.refetch()} />;
  if (memberships.error) return <ErrorBox error={memberships.error} onRetry={() => void memberships.refetch()} />;
  const pending = applications.data.filter((a) => a.status === "pending");
  const active = tenants.data.filter((t) => t.status === "active");
  return (
    <div>
      <PageHeader title="إدارة المنصة" subtitle="مرحبًا بك في مركز التحكم العام. من هنا تتابع التجار وطلبات الانضمام وحالة المنصة." />
      <div className="mb-5 flex flex-wrap gap-2">
        <Button asChild><Link to="/assistant"> <Bot className="me-2 size-4" /> المساعد الذكي</Link></Button>
        <div className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm text-muted-foreground"><ShieldCheck className="size-4 text-primary"/> صلاحية مالك المنصة</div>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card><div className="flex items-center gap-2 text-sm text-muted-foreground"><Building2 className="size-4"/> إجمالي الأنشطة</div><div className="mt-3 text-3xl font-bold"><Num>{tenants.data.length}</Num></div></Card>
        <Card><div className="flex items-center gap-2 text-sm text-muted-foreground"><CheckCircle2 className="size-4"/> الأنشطة النشطة</div><div className="mt-3 text-3xl font-bold"><Num>{active.length}</Num></div></Card>
        <Card><div className="flex items-center gap-2 text-sm text-muted-foreground"><ClipboardList className="size-4"/> طلبات قيد المراجعة</div><div className="mt-3 text-3xl font-bold"><Num>{pending.length}</Num></div></Card>
        <Card><div className="flex items-center gap-2 text-sm text-muted-foreground"><Users className="size-4"/> عضويات التجار</div><div className="mt-3 text-3xl font-bold"><Num>{memberships.data}</Num></div></Card>
      </div>
      <section id="applications" className="mt-8 scroll-mt-20">
        <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-bold">طلبات الانضمام</h2><span className="text-sm text-muted-foreground">{applications.data.length} طلب</span></div>
        {applications.data.length === 0 ? <Card className="text-sm text-muted-foreground">لا توجد طلبات انضمام حتى الآن.</Card> : <div className="space-y-2">{applications.data.map((a) => <Card key={a.id} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><p className="font-semibold">{a.business_name}</p><p className="text-sm text-muted-foreground">{a.contact_name} · {a.email}</p><p className="text-xs text-muted-foreground">{a.phone || "لا يوجد رقم هاتف"} · {new Date(a.created_at).toLocaleDateString("ar-EG")}</p></div><div className="flex flex-wrap items-center gap-2"><span className="inline-flex w-fit items-center gap-1 rounded-full border px-2.5 py-1 text-xs"><Clock3 className="size-3"/>{a.status === "pending" ? "بانتظار المراجعة" : a.status === "approved" ? "تمت الموافقة" : a.status === "rejected" ? "مرفوض" : a.status}</span>{a.status === "pending" && <><Button size="sm" disabled={reviewApplication.isPending} onClick={() => { if (window.confirm("تأكيد قبول الطلب وإنشاء حساب التاجر وإرسال الدعوة؟")) reviewApplication.mutate({ applicationId: a.id, action: "approve" }); }}>قبول وإرسال دعوة</Button><Button size="sm" variant="outline" disabled={reviewApplication.isPending} onClick={() => { if (window.confirm("تأكيد رفض طلب الانضمام؟")) reviewApplication.mutate({ applicationId: a.id, action: "reject" }); }}>رفض</Button></>}</div></Card>)}</div>}
      </section>
      <section id="tenants" className="mt-8 scroll-mt-20">
        <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-bold">إدارة التجار</h2><span className="text-sm text-muted-foreground">{tenants.data.length} نشاط</span></div>
        {tenants.data.length === 0 ? <Card className="text-sm text-muted-foreground">لا توجد أنشطة مسجلة حتى الآن.</Card> : <div className="space-y-2">{tenants.data.map((t) => <Card key={t.id} className="flex items-center justify-between gap-3"><div className="min-w-0"><p className="truncate font-semibold">{t.name}</p><p className="text-xs text-muted-foreground">{t.slug} · {new Date(t.created_at).toLocaleDateString("ar-EG")}</p></div><span className="shrink-0 rounded-full border px-2.5 py-1 text-xs">{t.status === "active" ? "نشط" : t.status === "suspended" ? "موقوف" : t.status}</span></Card>)}</div>}
      </section>
      <Card className="mt-8 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"><div><p className="font-semibold">الخطوة التالية في لوحة الإدارة</p><p className="text-sm text-muted-foreground">سنضيف إجراءات قبول ورفض الطلبات وإدارة حالة التجار بعد تأمين مسار التنفيذ وتسجيل العمليات الإدارية.</p></div><Link to="/assistant" className="flex items-center gap-1 text-sm font-medium">افتح المساعد <ArrowLeft className="size-4"/></Link></Card>
    </div>
  );
}
