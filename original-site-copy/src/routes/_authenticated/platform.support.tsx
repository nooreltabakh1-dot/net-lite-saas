import { useEffect, useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ArrowRight, CheckCircle2, Clock3, Pencil, RefreshCw, RotateCcw, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getPlatformExcludedTenantIds, isPlatformOwner } from "@/lib/platform-access";
import { notifyMerchantOfIssueReportStatus } from "@/lib/push.functions";
import { formatDateTime } from "@/lib/rules";
import { Card, EmptyState, ErrorBox, Loading, Pill, Segmented } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollSentinel, useAccumulatedPages } from "@/components/app/show-more";

export const Route = createFileRoute("/_authenticated/platform/support")({
  beforeLoad: async () => { if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" }); },
  head: () => ({ meta: [{ title: "الدعم الفني | إدارة المنصة" }] }),
  component: PlatformSupport,
});

const db = supabase as any;
const PAGE_SIZE = 20;
type StatusFilter = "open" | "in_progress" | "resolved";
type SupportRow = { kind: "report"; id: string; status: StatusFilter; created_at: string; tenant_id: string; issue_description: string; issue_location: string; tenants: { id: string; name: string; slug: string } | null } |
  { kind: "deleted"; id: string; status: StatusFilter; created_at: string; contact_name: string; contact_email: string; message: string };
const statusLabel: Record<string, string> = { open: "البلاغات الجديدة", in_progress: "قيد المراجعة", resolved: "تم الحل" };

function SupportWhatsappSetting({ onSaved }: { onSaved?: () => void }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState("");
  const [loaded, setLoaded] = useState(false);
  const current = useQuery({
    queryKey: ["platform-support-whatsapp"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("public_support_whatsapp");
      if (error) throw error;
      return typeof data === "string" ? data : "";
    },
  });
  useEffect(() => {
    if (!loaded && current.data !== undefined) {
      setValue(current.data);
      setLoaded(true);
    }
  }, [current.data, loaded]);
  const save = useMutation({
    mutationFn: async (next: string) => {
      const { data, error } = await supabase.rpc("set_platform_support_whatsapp", { p_number: next });
      if (error) throw error;
      return data;
    },
    onSuccess: async () => {
      toast.success("تم حفظ رقم واتساب الدعم");
      await queryClient.invalidateQueries({ queryKey: ["platform-support-whatsapp"] });
      onSaved?.();
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر حفظ الرقم"),
  });
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">يظهر على صفحة تسجيل الدخول في سطر "مش عارف تدخل؟ كلمنا واتساب". لو سيبته فاضي، السطر مش هيظهر خالص.</p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input dir="ltr" inputMode="tel" placeholder="+201234567890" value={value} onChange={(event) => setValue(event.target.value)} />
        <Button onClick={() => save.mutate(value.trim())} disabled={save.isPending}>حفظ الرقم</Button>
      </div>
    </div>
  );
}

function PlatformSupport() {
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<StatusFilter>("open");
  const [search, setSearch] = useState("");
  const [supportOpen, setSupportOpen] = useState(false);
  const queryClient = useQueryClient();
  const reports = useQuery({
    queryKey: ["platform-support-reports", page, filter, search],
    queryFn: async () => {
      const excludedTenantIds = await getPlatformExcludedTenantIds();
      let query = db.from("merchant_issue_reports")
        .select("id,tenant_id,submitted_by,issue_description,issue_location,status,created_at,tenants!inner(id,name,slug)", { count: "exact" })
        .eq("status", filter).order("created_at", { ascending: false });
      let totalQuery = db.from("merchant_issue_reports").select("id", { count: "exact", head: true }).eq("status", filter);
      if (search.trim()) {
        const term = search.trim().replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim();
        if (term) query = query.or(`name.ilike.%${term}%,slug.ilike.%${term}%`, { referencedTable: "tenants" });
      }
      for (const excludedId of excludedTenantIds) {
        query = query.neq("tenant_id", excludedId);
        totalQuery = totalQuery.neq("tenant_id", excludedId);
      }
      const [{ data, error, count }, { count: totalCount, error: totalError }] = await Promise.all([
        query.range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1),
        totalQuery,
      ]);
      if (error) throw error;
      if (totalError) throw totalError;
      return { rows: data ?? [], count: count ?? 0, totalCount: totalCount ?? 0 };
    },
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  });
  const accumulatedRows = useAccumulatedPages(page, reports.data?.rows);

  const deletedMessages = useQuery({
    queryKey: ["platform-account-access-support", filter],
    queryFn: async () => {
      const { data, error } = await db.from("account_access_support_messages")
        .select("id,contact_name,contact_email,account_status,message,status,created_at")
        .eq("status", filter).order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  });

  const notifyReportStatus = useServerFn(notifyMerchantOfIssueReportStatus);
  const updateStatus = useMutation({
    mutationFn: async ({ row, nextStatus }: { row: SupportRow; nextStatus: StatusFilter }) => {
      if (row.kind === "deleted") {
        const { data, error } = await db.from("account_access_support_messages")
          .update({ status: nextStatus, updated_at: new Date().toISOString() })
          .eq("id", row.id).eq("status", row.status).select("id,status").maybeSingle();
        if (error) throw error;
        if (!data) throw new Error("تم تحديث الرسالة بالفعل. حدّث القائمة وحاول مرة أخرى.");
        return { ...data, kind: "deleted" as const };
      }
      const { data, error } = await db.rpc("set_platform_issue_report_status", {
        p_report_id: row.id,
        p_status: nextStatus,
      });
      if (error) throw error;
      if (!data?.id) throw new Error("لم يتم تأكيد تحديث حالة البلاغ.");
      let notificationFailed = false;
      if (nextStatus === "in_progress" || nextStatus === "resolved") {
        try { await notifyReportStatus({ data: { reportId: row.id, status: nextStatus } }); }
        catch (notificationError) {
          notificationFailed = true;
          console.error("Could not notify merchant about issue report status", notificationError);
        }
      }
      return { ...data, kind: "report" as const, notificationFailed };
    },
    onSuccess: async (data) => {
      toast.success(data.kind === "report" && data.notificationFailed
        ? "تم تحديث البلاغ، لكن تعذر إرسال الإشعار للتاجر."
        : data.kind === "report" && data.tenant_reactivated
          ? "تم حل البلاغ وإعادة تفعيل حساب التاجر وإرسال الإشعار."
          : "تم تحديث حالة البلاغ.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["platform-support-reports"] }),
        queryClient.invalidateQueries({ queryKey: ["platform-account-access-support"] }),
        queryClient.invalidateQueries({ queryKey: ["platform-owner-reports"] }),
        queryClient.invalidateQueries({ queryKey: ["platform-dashboard-support"] }),
        queryClient.invalidateQueries({ queryKey: ["platform-tenants-directory"] }),
      ]);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر تحديث حالة البلاغ."),
  });

  if (reports.isLoading || deletedMessages.isLoading) return <Loading label="جارٍ تحميل صندوق الدعم..." />;
  if (reports.error) return <ErrorBox error={reports.error} onRetry={() => void reports.refetch()} />;
  if (deletedMessages.error) return <ErrorBox error={deletedMessages.error} onRetry={() => void deletedMessages.refetch()} />;

  const rows: SupportRow[] = [
    ...accumulatedRows.map((row: any) => ({ ...row, kind: "report" as const })),
    ...(deletedMessages.data ?? []).map((row: any) => ({ ...row, kind: "deleted" as const })),
  ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
   .filter((row) => {
     const term = search.trim().toLocaleLowerCase();
     if (!term) return true;
     return row.kind === "report"
       ? [row.tenants?.name, row.tenants?.slug, row.issue_description, row.issue_location].some((value) => String(value ?? "").toLocaleLowerCase().includes(term))
       : [row.contact_name, row.contact_email, row.message].some((value) => String(value ?? "").toLocaleLowerCase().includes(term));
   });

  const nextStatus = (status: StatusFilter): StatusFilter => status === "open" ? "in_progress" : status === "in_progress" ? "resolved" : "open";
  const actionLabel = (status: StatusFilter) => status === "open" ? "بدء المراجعة" : status === "in_progress" ? "تحديد كمحلول" : "إعادة فتح البلاغ";
  const ActionIcon = (status: StatusFilter) => status === "open" ? Clock3 : status === "in_progress" ? CheckCircle2 : RotateCcw;

  return <div className="space-y-5" dir="rtl">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <Link to="/platform" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><ArrowRight className="size-3" /> الرئيسية</Link>
        <h1 className="text-2xl font-bold">الدعم الفني وبلاغات التجار</h1>
        <p className="mt-1 text-sm text-muted-foreground">كل رسائل وبلاغات التجار في صندوق واحد حسب حالة المتابعة.</p>
      </div>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="icon" onClick={() => setSupportOpen(true)} aria-label="تعديل رقم واتساب الدعم" title="رقم واتساب الدعم للتجار"><Pencil className="size-4" /></Button>
        <Button variant="outline" size="icon" onClick={() => { void reports.refetch(); void deletedMessages.refetch(); }} aria-label="تحديث"><RefreshCw className="size-4" /></Button>
      </div>
    </div>
    <Dialog open={supportOpen} onOpenChange={setSupportOpen}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>رقم واتساب الدعم للتجار</DialogTitle></DialogHeader>
        <SupportWhatsappSetting onSaved={() => setSupportOpen(false)} />
      </DialogContent>
    </Dialog>
    <div className="relative">
      <Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input className="pr-9" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ابحث باسم التاجر أو البريد أو محتوى البلاغ" />
    </div>
    <Segmented value={filter} onChange={(value) => { setFilter(value as StatusFilter); setPage(0); }} options={[
      { value: "open", label: "البلاغات الجديدة" },
      { value: "in_progress", label: "قيد المراجعة" },
      { value: "resolved", label: "تم الحل" },
    ]} />
    <p className="text-xs text-muted-foreground">عدد العناصر المعروضة: <span className="font-semibold text-foreground">{rows.length.toLocaleString("en-US")}</span></p>
    {!rows.length ? <EmptyState title="لا توجد رسائل في الحالة دي" hint="أي بلاغ جديد أو رسالة دعم هتظهر هنا تلقائيًا." /> : <div className="space-y-3">
      {rows.map((row) => {
        const icon = ActionIcon(row.status);
        const tenantName = row.kind === "report" ? row.tenants?.name ?? "تاجر" : row.contact_name;
        const subtitle = row.kind === "report"
          ? (row.tenants?.slug ?? "بلاغ تاجر") + " · " + formatDateTime(row.created_at)
          : row.contact_email + " · حساب محذوف · " + formatDateTime(row.created_at);
        const description = row.kind === "report" ? row.issue_description : row.message;
        const location = row.kind === "report" ? row.issue_location : null;
        const Icon = icon;
        return <Card key={row.kind + ":" + row.id} className="space-y-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="font-bold">{row.kind === "report" && row.tenants?.id
                ? <a href={`/platform/tenants/${row.tenants.id}`} className="rounded-sm text-primary underline-offset-4 hover:underline">{tenantName}</a>
                : tenantName}</h2>
              <p className="text-xs text-muted-foreground" dir={row.kind === "deleted" ? "ltr" : undefined}>{subtitle}</p>
            </div>
            <Pill tone={row.status === "resolved" ? "success" : row.status === "in_progress" ? "warning" : "destructive"}>{statusLabel[row.status]}</Pill>
          </div>
          <div className="rounded-lg bg-muted/60 p-3">
            <p className="mb-1 text-xs font-semibold text-muted-foreground">{row.kind === "report" ? "وصف المشكلة" : "رسالة المستخدم"}</p>
            <p className="whitespace-pre-wrap text-sm leading-6">{description}</p>
          </div>
          {location ? <div className="rounded-lg bg-muted/60 p-3"><p className="mb-1 text-xs font-semibold text-muted-foreground">مكان ظهور المشكلة</p><p className="whitespace-pre-wrap text-sm">{location}</p></div> : null}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <p className="text-[11px] text-muted-foreground">رقم البلاغ: {row.id}</p>
            <Button size="sm" variant={row.status === "resolved" ? "outline" : "default"} disabled={updateStatus.isPending} onClick={() => updateStatus.mutate({ row, nextStatus: nextStatus(row.status) })}>
              <Icon className="ms-1 size-4" />{actionLabel(row.status)}
            </Button>
          </div>
        </Card>;
      })}
      {accumulatedRows.length < (reports.data?.count ?? 0) && <ScrollSentinel rearmKey={accumulatedRows.length} disabled={reports.isFetching} onLoadMore={() => { if (!reports.isFetching && accumulatedRows.length >= (page + 1) * PAGE_SIZE) setPage((value) => value + 1); }} />}
    </div>}
  </div>;
}
