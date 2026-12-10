import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Building2, Users, ClipboardList, CheckCircle2, Clock3, Bot, ShieldCheck,
  Search, RefreshCw, ArrowUpLeft, Store, Ban, Hourglass, CalendarDays,
  Mail, Phone, CircleCheck, CircleX, Activity, Sparkles,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Card, ErrorBox, Loading, PageHeader, Num, EmptyState, Pill } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/_authenticated/platform")({
  head: () => ({ meta: [{ title: "إدارة المنصة | Net Lite" }, { name: "description", content: "مركز التحكم العام وإدارة التجار وطلبات الانضمام." }] }),
  component: PlatformDashboard,
});

type TenantFilter = "all" | "active" | "trial" | "suspended" | "cancelled";
type ApplicationFilter = "all" | "pending" | "approved" | "rejected";

const tenantStatus: Record<string, { label: string; tone: "success" | "warning" | "destructive" | "muted" }> = {
  active: { label: "نشط", tone: "success" },
  trial: { label: "تجريبي", tone: "warning" },
  suspended: { label: "موقوف", tone: "destructive" },
  cancelled: { label: "ملغي", tone: "muted" },
};

function Metric({ title, value, hint, icon: Icon, tone = "default" }: {
  title: string; value: number; hint: string; icon: typeof Building2; tone?: "default" | "success" | "warning";
}) {
  const iconTone = tone === "success" ? "bg-success-soft text-success" : tone === "warning" ? "bg-warning-soft text-warning" : "bg-primary/10 text-primary";
  return (
    <Card className="relative overflow-hidden p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">{title}</p>
          <p className="mt-2 text-3xl font-bold tracking-tight"><Num>{value}</Num></p>
          <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
        </div>
        <span className={`flex size-11 shrink-0 items-center justify-center rounded-2xl ${iconTone}`}><Icon className="size-5" /></span>
      </div>
    </Card>
  );
}

function PlatformDashboard() {
  const queryClient = useQueryClient();
  const [tenantSearch, setTenantSearch] = useState("");
  const [applicationSearch, setApplicationSearch] = useState("");
  const [tenantFilter, setTenantFilter] = useState<TenantFilter>("all");
  const [applicationFilter, setApplicationFilter] = useState<ApplicationFilter>("pending");

  const tenants = useQuery({
    queryKey: ["platform-tenants"],
    queryFn: async () => {
      const { data, error } = await supabase.from("tenants").select("id,name,slug,status,created_at,updated_at").order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
  const applications = useQuery({
    queryKey: ["platform-applications"],
    queryFn: async () => {
      const { data, error } = await supabase.from("tenant_applications").select("id,business_name,contact_name,email,phone,notes,status,created_at,reviewed_at").order("created_at", { ascending: false });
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

  const reviewApplication = useMutation({
    mutationFn: async ({ applicationId, action }: { applicationId: string; action: "approve" | "reject" }) => {
      if (action === "approve") {
        const { data, error } = await supabase.functions.invoke("approve-tenant-application", { body: { applicationId } });
        if (error) throw error;
        if (data?.error) throw new Error(data.error);
        return data;
      }
      const { error } = await supabase.from("tenant_applications")
        .update({ status: "rejected", reviewed_at: new Date().toISOString() })
        .eq("id", applicationId).eq("status", "pending");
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

  const pending = applications.data?.filter((a) => a.status === "pending") ?? [];
  const active = tenants.data?.filter((t) => t.status === "active") ?? [];
  const trial = tenants.data?.filter((t) => t.status === "trial") ?? [];
  const suspended = tenants.data?.filter((t) => t.status === "suspended") ?? [];

  const visibleTenants = useMemo(() => (tenants.data ?? []).filter((t) => {
    const matchesFilter = tenantFilter === "all" || t.status === tenantFilter;
    const q = tenantSearch.trim().toLocaleLowerCase();
    return matchesFilter && (!q || [t.name, t.slug].some((v) => v.toLocaleLowerCase().includes(q)));
  }), [tenants.data, tenantFilter, tenantSearch]);

  const visibleApplications = useMemo(() => (applications.data ?? []).filter((a) => {
    const matchesFilter = applicationFilter === "all" || a.status === applicationFilter;
    const q = applicationSearch.trim().toLocaleLowerCase();
    return matchesFilter && (!q || [a.business_name, a.contact_name, a.email, a.phone].some((v) => (v ?? "").toLocaleLowerCase().includes(q)));
  }), [applications.data, applicationFilter, applicationSearch]);

  if (tenants.isLoading || applications.isLoading || memberships.isLoading) return <Loading label="جارٍ تجهيز مركز إدارة المنصة..." />;
  if (tenants.error) return <ErrorBox error={tenants.error} onRetry={() => void tenants.refetch()} />;
  if (applications.error) return <ErrorBox error={applications.error} onRetry={() => void applications.refetch()} />;
  if (memberships.error) return <ErrorBox error={memberships.error} onRetry={() => void memberships.refetch()} />;

  const refreshAll = () => {
    void Promise.all([tenants.refetch(), applications.refetch(), memberships.refetch()]);
  };

  return (
    <div className="space-y-7" dir="rtl">
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-primary via-primary to-primary/80 p-5 text-primary-foreground shadow-lg sm:p-7">
        <div className="pointer-events-none absolute -left-10 -top-16 size-56 rounded-full border-[28px] border-white/10" />
        <div className="pointer-events-none absolute -bottom-24 right-1/3 size-64 rounded-full border-[36px] border-white/10" />
        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="max-w-2xl">
            <div className="mb-3 inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">
              <ShieldCheck className="size-4" /> مساحة إدارة المالك
            </div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">مركز التحكم في Net Lite</h1>
            <p className="mt-2 max-w-xl text-sm leading-6 text-primary-foreground/85">
              تابع حالة المنصة، راجع طلبات الانضمام، وأدر مساحات التجار من مكان واحد.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button variant="secondary" onClick={refreshAll} disabled={tenants.isFetching || applications.isFetching || memberships.isFetching}>
              <RefreshCw className={`ms-1 size-4 ${tenants.isFetching || applications.isFetching ? "animate-spin" : ""}`} /> تحديث البيانات
            </Button>
            <Button asChild variant="outline" className="border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white">
              <Link to="/assistant"><Bot className="ms-1 size-4" /> المساعد الذكي</Link>
            </Button>
          </div>
        </div>
        <div className="relative mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-white/20 pt-4 text-xs text-primary-foreground/85">
          <span className="inline-flex items-center gap-1.5"><Activity className="size-4" /> متابعة إدارية مباشرة</span>
          <span className="inline-flex items-center gap-1.5"><ShieldCheck className="size-4" /> صلاحيات مالك المنصة</span>
          <span className="inline-flex items-center gap-1.5"><Sparkles className="size-4" /> حساب مستقل عن حسابات التجار</span>
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-center justify-between gap-2">
          <div><h2 className="text-lg font-bold">ملخص المنصة</h2><p className="text-xs text-muted-foreground">أرقام عامة لمساحات التجار وطلبات الانضمام.</p></div>
          <span className="text-xs text-muted-foreground">تتحدث عند إعادة التحميل</span>
        </div>
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <Metric title="إجمالي الأنشطة" value={tenants.data.length} hint="كل مساحات التجار المسجلة" icon={Building2} />
          <Metric title="الأنشطة النشطة" value={active.length} hint="مساحات متاحة حاليًا" icon={CheckCircle2} tone="success" />
          <Metric title="طلبات تنتظر قرارك" value={pending.length} hint="تحتاج مراجعة وقبول أو رفض" icon={ClipboardList} tone="warning" />
          <Metric title="عضويات التجار" value={memberships.data} hint="حسابات مرتبطة بمساحات التجار" icon={Users} />
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="flex items-center justify-between rounded-2xl border bg-card px-4 py-3"><span className="flex items-center gap-2 text-sm text-muted-foreground"><Hourglass className="size-4" /> تجريبي</span><b className="text-lg"><Num>{trial.length}</Num></b></div>
          <div className="flex items-center justify-between rounded-2xl border bg-card px-4 py-3"><span className="flex items-center gap-2 text-sm text-muted-foreground"><Ban className="size-4" /> موقوف</span><b className="text-lg"><Num>{suspended.length}</Num></b></div>
          <div className="col-span-2 flex items-center justify-between rounded-2xl border bg-card px-4 py-3 sm:col-span-1"><span className="flex items-center gap-2 text-sm text-muted-foreground"><CalendarDays className="size-4" /> كل الطلبات</span><b className="text-lg"><Num>{applications.data.length}</Num></b></div>
        </div>
      </section>

      <section id="applications" className="scroll-mt-20 space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div><div className="flex items-center gap-2"><h2 className="text-lg font-bold">طلبات انضمام التجار</h2>{pending.length > 0 && <Pill tone="warning">{pending.length} بانتظارك</Pill>}</div><p className="text-xs text-muted-foreground">راجع بيانات النشاط قبل إرسال دعوة التفعيل.</p></div>
          <div className="relative w-full sm:max-w-xs"><Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input className="pr-9" value={applicationSearch} onChange={(e) => setApplicationSearch(e.target.value)} placeholder="ابحث بالاسم أو البريد أو الهاتف" /></div>
        </div>
        <div className="flex gap-1 overflow-x-auto rounded-2xl bg-muted p-1 [scrollbar-width:none]">
          {([{ value: "pending", label: "قيد المراجعة" }, { value: "approved", label: "تمت الموافقة" }, { value: "rejected", label: "مرفوض" }, { value: "all", label: "الكل" }] as const).map((f) => (
            <button key={f.value} type="button" onClick={() => setApplicationFilter(f.value)} className={`flex-1 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${applicationFilter === f.value ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
              {f.label}{f.value === "pending" ? ` (${pending.length})` : ""}
            </button>
          ))}
        </div>
        {visibleApplications.length === 0 ? (
          <EmptyState title={applicationSearch ? "لا توجد نتائج مطابقة" : applicationFilter === "pending" ? "لا توجد طلبات معلقة" : "لا توجد طلبات في هذا التصنيف"} hint={applicationSearch ? "جرّب البحث باسم النشاط أو البريد الإلكتروني." : "ستظهر طلبات التجار هنا عند إرسالها من صفحة الانضمام."} />
        ) : (
          <div className="grid gap-3">
            {visibleApplications.map((a) => (
              <Card key={a.id} className="space-y-3 p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2"><h3 className="font-bold">{a.business_name}</h3>
                      <Pill tone={a.status === "approved" ? "success" : a.status === "rejected" ? "destructive" : "warning"}>{a.status === "pending" ? "بانتظار المراجعة" : a.status === "approved" ? "تمت الموافقة" : "مرفوض"}</Pill>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">{a.contact_name}</p>
                  </div>
                  <span className="text-xs text-muted-foreground">{new Date(a.created_at).toLocaleString("ar-EG")}</span>
                </div>
                <div className="grid gap-2 text-sm sm:grid-cols-2">
                  <p className="flex min-w-0 items-center gap-2 text-muted-foreground"><Mail className="size-4 shrink-0" /><span dir="ltr" className="truncate">{a.email}</span></p>
                  <p className="flex items-center gap-2 text-muted-foreground"><Phone className="size-4 shrink-0" /><span dir="ltr">{a.phone || "لم يضف رقم هاتف"}</span></p>
                </div>
                {a.notes && <p className="rounded-xl bg-muted/70 p-3 text-sm leading-6">{a.notes}</p>}
                {a.status === "pending" && <div className="flex flex-col gap-2 border-t pt-3 sm:flex-row sm:justify-end">
                  <Button disabled={reviewApplication.isPending} onClick={() => { if (window.confirm(`تأكيد قبول طلب ${a.business_name} وإنشاء مساحة التاجر وإرسال دعوة؟`)) reviewApplication.mutate({ applicationId: a.id, action: "approve" }); }}>
                    <CircleCheck className="ms-1 size-4" /> قبول وإرسال دعوة
                  </Button>
                  <Button variant="outline" className="text-destructive hover:text-destructive" disabled={reviewApplication.isPending} onClick={() => { if (window.confirm(`تأكيد رفض طلب ${a.business_name}؟`)) reviewApplication.mutate({ applicationId: a.id, action: "reject" }); }}>
                    <CircleX className="ms-1 size-4" /> رفض الطلب
                  </Button>
                </div>}
              </Card>
            ))}
          </div>
        )}
      </section>

      <section id="tenants" className="scroll-mt-20 space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div><h2 className="text-lg font-bold">إدارة مساحات التجار</h2><p className="text-xs text-muted-foreground">عرض حالة كل نشاط وتاريخ إنشائه. لا يتم تعديل بيانات التاجر من هذه الشاشة.</p></div>
          <div className="relative w-full sm:max-w-xs"><Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input className="pr-9" value={tenantSearch} onChange={(e) => setTenantSearch(e.target.value)} placeholder="ابحث باسم النشاط أو رابطه" /></div>
        </div>
        <div className="flex gap-1 overflow-x-auto rounded-2xl bg-muted p-1 [scrollbar-width:none]">
          {([{ value: "all", label: "الكل" }, { value: "active", label: "نشط" }, { value: "trial", label: "تجريبي" }, { value: "suspended", label: "موقوف" }, { value: "cancelled", label: "ملغي" }] as const).map((f) => (
            <button key={f.value} type="button" onClick={() => setTenantFilter(f.value)} className={`flex-1 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${tenantFilter === f.value ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>{f.label}</button>
          ))}
        </div>
        {visibleTenants.length === 0 ? (
          <EmptyState title="لا توجد أنشطة مطابقة" hint="جرّب تغيير كلمة البحث أو تصنيف الحالة." />
        ) : (
          <div className="overflow-hidden rounded-2xl border bg-card">
            <div className="hidden grid-cols-[minmax(0,1fr)_130px_150px] gap-3 border-b bg-muted/50 px-4 py-3 text-xs font-semibold text-muted-foreground sm:grid"><span>النشاط التجاري</span><span>الحالة</span><span>تاريخ التسجيل</span></div>
            {visibleTenants.map((t, index) => {
              const status = tenantStatus[t.status] ?? { label: t.status, tone: "muted" as const };
              return <div key={t.id} className={`grid gap-2 p-4 sm:grid-cols-[minmax(0,1fr)_130px_150px] sm:items-center ${index ? "border-t" : ""}`}>
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Store className="size-5" /></span>
                  <div className="min-w-0"><p className="truncate font-semibold">{t.name}</p><p className="truncate text-xs text-muted-foreground" dir="ltr">{t.slug}</p></div>
                </div>
                <div><span className="sm:hidden me-1 text-xs text-muted-foreground">الحالة:</span><Pill tone={status.tone}>{status.label}</Pill></div>
                <p className="text-xs text-muted-foreground"><span className="sm:hidden">تاريخ التسجيل: </span>{new Date(t.created_at).toLocaleDateString("ar-EG")}</p>
              </div>;
            })}
          </div>
        )}
      </section>

      <section className="grid gap-3 md:grid-cols-2">
        <Card className="flex items-start gap-3 p-4">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Bot className="size-5" /></span>
          <div className="min-w-0 flex-1"><h3 className="font-semibold">المساعد الذكي</h3><p className="mt-1 text-sm text-muted-foreground">افتح المساعد لمتابعة العمل الإداري والمساعدة في المهام.</p><Link to="/assistant" className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-primary">فتح المساعد <ArrowUpLeft className="size-4" /></Link></div>
        </Card>
        <Card className="flex items-start gap-3 p-4">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-success-soft text-success"><ShieldCheck className="size-5" /></span>
          <div className="min-w-0 flex-1"><h3 className="font-semibold">فصل صلاحيات الحسابات</h3><p className="mt-1 text-sm text-muted-foreground">هذه لوحة مالك المنصة، وبيانات التشغيل الخاصة بكل تاجر تظل داخل مساحة نشاطه المستقلة.</p></div>
        </Card>
      </section>
    </div>
  );
}
