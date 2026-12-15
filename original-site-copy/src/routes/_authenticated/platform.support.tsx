import { useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ArrowRight, Bug, CheckCircle2, Clock3, RefreshCw, Search, RotateCcw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getPlatformExcludedTenantIds, isPlatformOwner } from "@/lib/platform-access";
import { notifyMerchantOfIssueReportStatus } from "@/lib/push.functions";
import { formatDateTime } from "@/lib/rules";
import { Card, EmptyState, ErrorBox, Loading, Pill, Segmented } from "@/components/app/common";
import { Button } from "@/components/ui/button";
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
const statusLabel: Record<string, string> = { open: "البلاغات الجديدة", in_progress: "قيد المراجعة", resolved: "تم الحل" };

function PlatformSupport() {
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<StatusFilter>("open");
  const [supportSection, setSupportSection] = useState<"reports" | "suspended" | "deleted">("reports");
  const [search, setSearch] = useState("");
  const queryClient = useQueryClient();
  const reports = useQuery({
    queryKey: ["platform-support-reports", page, filter, search],
    queryFn: async () => {
      const excludedTenantIds = await getPlatformExcludedTenantIds();
      let query = db.from("merchant_issue_reports")
        .select("id,tenant_id,submitted_by,issue_description,issue_location,status,created_at,tenants!inner(id,name,slug)", { count: "exact" })
        .order("created_at", { ascending: false })
        .eq("status", filter);
      let totalQuery = db.from("merchant_issue_reports").select("id", { count: "exact", head: true });
      for (const excludedId of excludedTenantIds) {
        query = query.neq("tenant_id", excludedId);
        totalQuery = totalQuery.neq("tenant_id", excludedId);
      }
      if (search.trim()) {
        const term = search.trim().replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim();
        if (!term) {
          const { count: totalCount, error: totalError } = await totalQuery;
          if (totalError) throw totalError;
          return { rows: [], count: 0, totalCount: totalCount ?? 0 };
        }
        // Filter through the tenant relation instead of fetching an arbitrary first 100 tenant IDs.
        query = query.or(`name.ilike.%${term}%,slug.ilike.%${term}%`, { referencedTable: "tenants" });
      }
      const [{ data, error, count }, { count: totalCount, error: totalError }] = await Promise.all([
        query.range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1),
        totalQuery,
      ]);
      if (error) throw error;
      if (totalError) throw totalError;
      return { rows: data ?? [], count: count ?? 0, totalCount: totalCount ?? 0 };
    },
  });
  const accumulatedRows = useAccumulatedPages(page, reports.data?.rows);

  const accessMessages = useQuery({
    queryKey: ["platform-account-access-support"],
    queryFn: async () => {
      const { data, error } = await db.from("account_access_support_messages")
        .select("id,contact_name,contact_email,account_status,message,status,created_at")
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  });

  const updateAccessMessageStatus = useMutation({
    mutationFn: async ({ id, currentStatus, nextStatus }: { id: string; currentStatus: string; nextStatus: string }) => {
      const { data, error } = await db.from("account_access_support_messages")
        .update({ status: nextStatus, updated_at: new Date().toISOString() })
        .eq("id", id)
        .eq("status", currentStatus)
        .select("id,status")
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("تم تحديث الرسالة بالفعل. حدّث القائمة وحاول مرة أخرى.");
      return data;
    },
    onSuccess: async () => {
      toast.success("تم تحديث حالة رسالة الدعم.");
      await queryClient.invalidateQueries({ queryKey: ["platform-account-access-support"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر تحديث رسالة الدعم."),
  });

  const notifyReportStatus = useServerFn(notifyMerchantOfIssueReportStatus);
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
      if (nextStatus === "in_progress" || nextStatus === "resolved") {
        try {
          await notifyReportStatus({ data: { reportId: id, status: nextStatus } });
        } catch (notificationError) {
          console.error("Could not notify merchant about issue report status", notificationError);
          return { ...data, notificationFailed: true };
        }
      }
      return data;
    },
    onSuccess: async (data) => {
      toast.success(data.notificationFailed
        ? "تم تحديث حالة البلاغ، لكن تعذر إرسال الإشعار للتاجر."
        : "تم تحديث حالة البلاغ وإرسال الإشعار للتاجر.");
      await queryClient.invalidateQueries({ queryKey: ["platform-support-reports"] });
      await queryClient.invalidateQueries({ queryKey: ["platform-owner-reports"] });
      await queryClient.invalidateQueries({ queryKey: ["platform-dashboard-support"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر تحديث حالة البلاغ."),
  });

  if (reports.isLoading) return <Loading label="جارٍ تحميل بلاغات الدعم..." />;
  if (reports.error) return <ErrorBox error={reports.error} onRetry={() => void reports.refetch()} />;
  const result = reports.data;
  const rows = accumulatedRows;
  const tenants = new Map(rows.map((row: any) => [row.tenant_id, row.tenants]));
  return <div className="space-y-5" dir="rtl">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><Link to="/platform" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><ArrowRight className="size-3" /> الرئيسية</Link><h1 className="text-2xl font-bold">الدعم الفني وبلاغات التجار</h1><p className="mt-1 text-sm text-muted-foreground">متابعة بلاغات التجار وتحديث حالتها من حساب مالك المنصة فقط.</p></div>
      <Button variant="outline" size="icon" onClick={() => void reports.refetch()} aria-label="تحديث"><RefreshCw className="size-4" /></Button>
    </div>
    <Segmented value={supportSection} onChange={(value) => setSupportSection(value as "reports" | "suspended" | "deleted")} options={[{value:"reports",label:"بلاغات التجار"},{value:"suspended",label:"الحسابات الموقوفة"},{value:"deleted",label:"الحسابات المحذوفة"}]} />
    {supportSection === "reports" && <>
    <div className="relative">
      <Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input className="pr-9" value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} placeholder="ابحث باسم التاجر أو رابطه" />
    </div>
    <p className="text-xs text-muted-foreground">عدد البلاغات: <span className="font-semibold text-foreground">{result.totalCount.toLocaleString("en-US")}</span></p>
    <div className="min-w-0">
      <Segmented value={filter} onChange={(value) => {setFilter(value as StatusFilter);setPage(0);}} options={[{value:"open",label:"البلاغات الجديدة"},{value:"in_progress",label:"قيد المراجعة"},{value:"resolved",label:"تم الحل"}]} />
    </div>
    {!rows.length ? <EmptyState title="لا توجد بلاغات مطابقة" hint="ستظهر بلاغات التجار هنا عند إرسالها." /> : <div className="space-y-3">
      {rows.map((row: any) => {
        const tenant = tenants.get(row.tenant_id);
        const nextStatus = row.status === "open" ? "in_progress" : row.status === "in_progress" ? "resolved" : "open";
        const actionLabel = row.status === "open" ? "بدء المراجعة" : row.status === "in_progress" ? "تحديد كمحلول" : "إعادة فتح البلاغ";
        const ActionIcon = row.status === "open" ? Clock3 : row.status === "in_progress" ? CheckCircle2 : RotateCcw;
        return <Card key={row.id} className="space-y-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-bold"><a href={`/platform/tenants/${row.tenant_id}`} className="rounded-sm text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{tenant?.name ?? "تاجر"}</a></h2><p className="text-xs text-muted-foreground">{tenant?.slug ?? ""} · {formatDateTime(row.created_at)}</p></div><Pill tone={row.status === "resolved" ? "success" : row.status === "in_progress" ? "warning" : "destructive"}>{statusLabel[row.status] ?? row.status}</Pill></div>
          <div className="rounded-lg bg-muted/60 p-3"><p className="mb-1 text-xs font-semibold text-muted-foreground">وصف المشكلة</p><p className="whitespace-pre-wrap text-sm leading-6">{row.issue_description}</p></div>
          <div className="rounded-lg bg-muted/60 p-3"><p className="mb-1 text-xs font-semibold text-muted-foreground">مكان ظهور المشكلة</p><p className="whitespace-pre-wrap text-sm">{row.issue_location}</p></div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3"><p className="text-[11px] text-muted-foreground">رقم البلاغ: {row.id}</p><Button size="sm" variant={row.status === "resolved" ? "outline" : "default"} disabled={updateStatus.isPending} onClick={() => updateStatus.mutate({ id: row.id, currentStatus: row.status, nextStatus })}><ActionIcon className="ms-1 size-4" />{actionLabel}</Button></div>
        </Card>;
      })}
      {rows.length < result.count && <ScrollSentinel rearmKey={rows.length} disabled={reports.isFetching} onLoadMore={() => { if (!reports.isFetching && rows.length >= (page + 1) * PAGE_SIZE) setPage((value) => value + 1); }} /> }
    </div>}
    </>}


    {supportSection !== "reports" && <section className="space-y-3">
      <div>
        <h2 className="text-lg font-bold">{supportSection === "suspended" ? "رسائل الحسابات الموقوفة" : "رسائل الحسابات المحذوفة"}</h2>
        <p className="mt-1 text-xs text-muted-foreground">{supportSection === "suspended" ? "رسائل التجار الموقوفة المرتبطة بصندوق الدعم." : "رسائل أصحاب الحسابات المحذوفة التي لا تملك جلسة دخول."}</p>
      </div>
      {accessMessages.isLoading ? <Loading label="جارٍ تحميل رسائل الحسابات..." /> :
        accessMessages.error ? <ErrorBox error={accessMessages.error} onRetry={() => void accessMessages.refetch()} /> :
        !accessMessages.data?.some((row: any) => row.account_status === (supportSection === "suspended" ? "suspended" : "deleted")) ? <EmptyState title="لا توجد رسائل في هذا القسم" hint="ستظهر الرسائل هنا عند إرسالها." /> :
        <div className="space-y-3">
          {accessMessages.data.filter((row: any) => row.account_status === (supportSection === "suspended" ? "suspended" : "deleted")).map((row: any) => {
            const nextStatus = row.status === "open" ? "in_progress" : row.status === "in_progress" ? "resolved" : "open";
            const actionLabel = row.status === "open" ? "بدء المراجعة" : row.status === "in_progress" ? "تحديد كمحلول" : "إعادة فتح الرسالة";
            const ActionIcon = row.status === "open" ? Clock3 : row.status === "in_progress" ? CheckCircle2 : RotateCcw;
            return <Card key={row.id} className="space-y-3 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-bold">{row.contact_name}</h3>
                  <p className="text-xs text-muted-foreground" dir="ltr">{row.contact_email}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{row.account_status === "suspended" ? "حساب موقوف" : "حساب محذوف"} · {formatDateTime(row.created_at)}</p>
                </div>
                <Pill tone={row.status === "resolved" ? "success" : row.status === "in_progress" ? "warning" : "destructive"}>{statusLabel[row.status] ?? row.status}</Pill>
              </div>
              <div className="rounded-lg bg-muted/60 p-3">
                <p className="mb-1 text-xs font-semibold text-muted-foreground">رسالة المستخدم</p>
                <p className="whitespace-pre-wrap text-sm leading-6">{row.message}</p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                <p className="text-[11px] text-muted-foreground">رقم الرسالة: {row.id}</p>
                <Button size="sm" variant={row.status === "resolved" ? "outline" : "default"} disabled={updateAccessMessageStatus.isPending} onClick={() => updateAccessMessageStatus.mutate({ id: row.id, currentStatus: row.status, nextStatus })}>
                  <ActionIcon className="ms-1 size-4" />{actionLabel}
                </Button>
              </div>
            </Card>;
          })}
        </div>}
    </section>
    </section>}
  </div>;
}
