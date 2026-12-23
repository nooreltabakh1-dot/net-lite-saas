import { useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Search, Mail, Phone, CircleCheck, CircleX, RefreshCw, ScanSearch, Send, Copy } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getPlatformExcludedApplicationIds, isPlatformOwner } from "@/lib/platform-access";
import { formatDateTime } from "@/lib/rules";
import { Card, ErrorBox, Loading, EmptyState, Pill, Segmented } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollSentinel, useAccumulatedPages } from "@/components/app/show-more";
import { Textarea } from "@/components/ui/textarea";
import { sectionLabel, type SectionKey } from "@/lib/section-requests";
import { notifyMerchantOfApplicationApproval, notifyMerchantOfApplicationDecision, notifyMerchantOfSectionRequestApproval } from "@/lib/push.functions";

export const Route = createFileRoute("/_authenticated/platform/applications")({
  beforeLoad: async () => { if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" }); },
  head: () => ({ meta: [{ title: "طلبات الانضمام | إدارة المنصة" }] }),
  component: PlatformApplications,
});

/** UI sections: pending (new + inviting), approved, rejected */
type Section = "pending" | "approved" | "rejected";
const PAGE_SIZE = 20;

/** Return the current Cairo calendar day as an inclusive start and exclusive end. */
function getCairoDayRange(now = new Date()) {
  const parts = (date) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Cairo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
  const current = Object.fromEntries(parts(now).map(({ type, value }) => [type, value]));
  const nextDate = new Date(Date.UTC(Number(current.year), Number(current.month) - 1, Number(current.day) + 1));
  const next = Object.fromEntries(parts(nextDate).map(({ type, value }) => [type, value]));
  const offsetFor = (date) => {
    const reference = new Date(`${date}T12:00:00.000Z`);
    const value = new Intl.DateTimeFormat("en-US", {
      timeZone: "Africa/Cairo",
      timeZoneName: "longOffset",
    }).formatToParts(reference).find((part) => part.type === "timeZoneName")?.value ?? "GMT";
    return value === "GMT" ? "+00:00" : value.replace("GMT", "");
  };
  const currentDate = `${current.year}-${current.month}-${current.day}`;
  const nextDay = `${next.year}-${next.month}-${next.day}`;
  return {
    start: new Date(`${currentDate}T00:00:00${offsetFor(currentDate)}`).toISOString(),
    end: new Date(`${nextDay}T00:00:00${offsetFor(nextDay)}`).toISOString(),
  };
}

function PlatformApplications() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [section, setSection] = useState<Section>("pending");
  const [page, setPage] = useState(0);
  const [inspected, setInspected] = useState<{ id: string; data: any } | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [copiedInviteLink, setCopiedInviteLink] = useState<{ id: string; url: string } | null>(null);

  const assessmentLabels: Record<string, string> = {
    consistent_completed: "العملية مكتملة ومتسقة",
    rolled_back_cleanly: "تم التراجع بالكامل",
    missing_operation_record: "لا يوجد سجل دائم للعملية",
    reconciliation_required: "تحتاج مطابقة يدوية",
    state_mismatch: "يوجد اختلاف بين الحالات",
    manual_review_required: "تحتاج مراجعة يدوية",
  };

  const inspect = useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.functions.invoke("inspect-tenant-application-onboarding", {
        body: { applicationId: id },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      return data;
    },
    onSuccess: (data, id) => setInspected({ id, data }),
    onError: (e) => toast.error(e instanceof Error ? e.message : "تعذر فحص حالة التجهيز."),
  });

  const manageInvite = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: "resend" | "copy-link" }) => {
      const { data, error } = await supabase.functions.invoke("manage-tenant-application-invite", {
        body: { applicationId: id, action },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      return data;
    },
    onSuccess: async (data, variables) => {
      if (variables.action === "resend") {
        toast.success(data?.message ?? "تم إرسال الدعوة مرة أخرى.");
        return;
      }
      const url = typeof data?.actionLink === "string" ? data.actionLink : "";
      if (!url) {
        toast.error("تعذر إنشاء رابط الدعوة.");
        return;
      }
      setCopiedInviteLink({ id: variables.id, url });
      try {
        await navigator.clipboard.writeText(url);
        toast.success("تم نسخ رابط الدعوة.");
      } catch {
        toast.error("الرابط جاهز. انسخه من الحقل الظاهر.");
      }
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر تنفيذ إجراء الدعوة."),
  });

  const applications = useQuery({
    queryKey: ["platform-applications", section, search, page],
    queryFn: async () => {
      const excludedApplicationIds = await getPlatformExcludedApplicationIds();
      const today = getCairoDayRange();
      let query = supabase
        .from("tenant_applications")
        .select("id,business_name,contact_name,email,phone,notes,requested_section,status,created_at,reviewed_at,rejection_reason", { count: "exact" })
        .order("created_at", { ascending: false });

      if (excludedApplicationIds.length) {
        query = query.not("id", "in", `(${excludedApplicationIds.join(",")})`);
      }

      if (section === "pending") {
        query = query.in("status", ["pending", "inviting"]);
      } else {
        query = query
          .eq("status", section)
          .gte("reviewed_at", today.start)
          .lt("reviewed_at", today.end);
      }

      const term = search.trim().replace(/[^\p{L}\p{N}\s@.+-]/gu, " ").replace(/\s+/g, " ").trim();
      if (term) {
        query = query.or(
          `business_name.ilike.%${term}%,contact_name.ilike.%${term}%,email.ilike.%${term}%,phone.ilike.%${term}%`,
        );
      }

      const excludedFilter = (q: any) =>
        excludedApplicationIds.length ? q.not("id", "in", `(${excludedApplicationIds.join(",")})`) : q;

      const [
        { data, error, count },
        { count: pendingCount, error: pendingError },
        { count: approvedCount, error: approvedError },
        { count: rejectedCount, error: rejectedError },
      ] = await Promise.all([
        query.range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1),
        excludedFilter(
          supabase.from("tenant_applications").select("id", { count: "exact", head: true }).in("status", ["pending", "inviting"]),
        ),
        excludedFilter(
          supabase.from("tenant_applications").select("id", { count: "exact", head: true })
            .eq("status", "approved")
            .gte("reviewed_at", today.start)
            .lt("reviewed_at", today.end),
        ),
        excludedFilter(
          supabase.from("tenant_applications").select("id", { count: "exact", head: true })
            .eq("status", "rejected")
            .gte("reviewed_at", today.start)
            .lt("reviewed_at", today.end),
        ),
      ]);

      if (error) throw error;
      if (pendingError) throw pendingError;
      if (approvedError) throw approvedError;
      if (rejectedError) throw rejectedError;

      return {
        rows: data ?? [],
        count: count ?? 0,
        pendingCount: pendingCount ?? 0,
        approvedCount: approvedCount ?? 0,
        rejectedCount: rejectedCount ?? 0,
        totalCount: (pendingCount ?? 0) + (approvedCount ?? 0) + (rejectedCount ?? 0),
      };
    },
    staleTime: 15_000,
  });

  const accumulatedRows = useAccumulatedPages(page, applications.data?.rows);

  const review = useMutation({
    mutationFn: async ({
      id,
      action,
      reason,
    }: {
      id: string;
      action: "approve" | "reject";
      reason?: string;
    }) => {
      if (action === "approve") {
        const { data, error } = await supabase.functions.invoke("approve-tenant-application", {
          body: { applicationId: id },
        });
        if (error) throw error;
        if (data?.error) throw new Error(data.error);
        if (data?.pushSubscriptionTransferred && data?.tenantId && data?.userId) {
          try {
            await notifyMerchantOfApplicationApproval({
              data: { applicationId: id, tenantId: data.tenantId, userId: data.userId },
            });
          } catch (pushError) {
            console.warn("Merchant was approved but the first push notification could not be sent", pushError);
          }
        }
        // WhatsApp confirmation on the number the merchant entered with the request.
        try {
          await notifyMerchantOfApplicationDecision({ data: { applicationId: id, decision: "approved" } });
        } catch (whatsappError) {
          console.warn("Merchant was approved but the WhatsApp message could not be sent", whatsappError);
        }
        return data;
      }

      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!authData.user) throw new Error("انتهت الجلسة؛ سجّل الدخول مرة أخرى.");

      const trimmedReason = reason?.trim() || null;
      const { data, error } = await supabase
        .from("tenant_applications")
        .update({
          status: "rejected",
          reviewed_at: new Date().toISOString(),
          reviewed_by: authData.user.id,
          rejection_reason: trimmedReason,
        })
        .eq("id", id)
        .eq("status", "pending")
        .select("id")
        .maybeSingle();

      if (error) throw error;
      if (!data) throw new Error("الطلب لم يعد في حالة انتظار المراجعة.");
      // WhatsApp rejection message, carrying the reason when one was written.
      try {
        await notifyMerchantOfApplicationDecision({
          data: { applicationId: id, decision: "rejected", ...(trimmedReason ? { reason: trimmedReason } : {}) },
        });
      } catch (whatsappError) {
        console.warn("Application was rejected but the WhatsApp message could not be sent", whatsappError);
      }
      return data;
    },
    onSuccess: (_, v) => {
      setRejectingId(null);
      setRejectReason("");
      toast.success(v.action === "approve" ? "تم قبول الطلب وإرسال الدعوة." : "تم رفض الطلب.");
      void qc.invalidateQueries({ queryKey: ["platform-applications"] });
      void qc.invalidateQueries({ queryKey: ["platform-dashboard-application-counts"] });
      void qc.invalidateQueries({ queryKey: ["platform-tenants"] });
      void qc.invalidateQueries({ queryKey: ["platform-dashboard-tenant-counts"] });
      void qc.invalidateQueries({ queryKey: ["platform-memberships-count"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "تعذر تنفيذ الإجراء."),
  });

  const sectionRequests = useQuery({
    queryKey: ["platform-tenant-section-requests"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("tenant_section_requests")
        .select("id,user_id,source_tenant_id,requested_section,status,merchant_note,admin_note,created_at")
        .order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      const tenantIds = [...new Set((data ?? []).map((row: any) => row.source_tenant_id))];
      const { data: tenants, error: tenantError } = await (supabase as any).from("tenants")
        .select("id,name").in("id", tenantIds);
      if (tenantError) throw tenantError;
      const names = new Map((tenants ?? []).map((tenant: any) => [tenant.id, tenant.name]));
      return (data ?? []).map((row: any) => ({ ...row, source_name: names.get(row.source_tenant_id) ?? "نشاط غير معروف" }));
    },
    staleTime: 10_000,
  });

  const sectionReview = useMutation({
    mutationFn: async ({ id, approve, note }: { id: string; approve: boolean; note: string }) => {
      const { data, error } = await supabase.rpc("review_tenant_section_request", {
        p_request_id: id, p_approve: approve, p_admin_note: note,
      } as any);
      if (error) throw error;
      return data;
    },
    onSuccess: async (_data, variables) => {
      toast.success(variables.approve ? "تمت الموافقة وإنشاء القسم" : "تم رفض طلب إضافة القسم");
      await qc.invalidateQueries({ queryKey: ["platform-tenant-section-requests"] });
      if (variables.approve) {
        try {
          await notifyMerchantOfSectionRequestApproval({ data: { requestId: variables.id } });
        } catch (pushError) {
          console.warn("Section was created but the merchant notification could not be sent", pushError);
        }
      }
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر مراجعة الطلب"),
  });

  if (applications.isLoading) return <Loading label="جارٍ تحميل طلبات الانضمام..." />;
  if (applications.error) return <ErrorBox error={applications.error} onRetry={() => void applications.refetch()} />;

  const { count, pendingCount, approvedCount, rejectedCount, totalCount } = applications.data;
  const allRows = accumulatedRows;
  // Section-add requests live in their own table and join the matching status
  // bucket here, so the list is one place to review both kinds of request.
  const sectionRows = (sectionRequests.data ?? []).filter((row: any) => row.status === section);
  const mergedRows: ({ kind: "application"; at: string; application: any } | { kind: "section"; at: string; sectionRow: any })[] = [
    ...allRows.map((a: any) => ({ kind: "application" as const, at: a.created_at, application: a })),
    ...sectionRows.map((row: any) => ({ kind: "section" as const, at: row.created_at, sectionRow: row })),
  ].sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0));

  return (
    <div className="space-y-5" dir="rtl">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">طلبات انضمام التجار</h1>
          <p className="mt-1 text-sm text-muted-foreground">راجع الطلبات الجديدة وقرر قبولها أو رفضها.</p>
        </div>
        <Button variant="outline" size="icon" onClick={() => void applications.refetch()} aria-label="تحديث">
          <RefreshCw className="size-4" />
        </Button>
      </div>

      <div className="relative">
        <Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          className="pr-9"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(0);
          }}
          placeholder="ابحث بالاسم أو البريد أو الهاتف"
        />
      </div>

      <p className="text-sm text-muted-foreground">
        عدد الطلبات: <strong className="text-foreground tabular-nums">{totalCount.toLocaleString("ar-EG-u-nu-latn")}</strong>
      </p>

      <Segmented
        value={section}
        onChange={(value) => {
          setSection(value);
          setPage(0);
          setRejectingId(null);
          setRejectReason("");
        }}
        options={[
          { value: "pending", label: "قيد الانتظار", count: pendingCount },
          { value: "approved", label: "تمت الموافقة", count: approvedCount },
          { value: "rejected", label: "المرفوض", count: rejectedCount },
        ]}
      />

      {mergedRows.length === 0 ? (
        <EmptyState title="لا توجد طلبات في هذا القسم" hint="طلبات التجار الجديدة هتظهر هنا." />
      ) : (
        <div className="grid gap-3">
          {mergedRows.map((item) => {
            if (item.kind === "section") {
              return (
                <SectionRequestCard
                  key={`section-${item.sectionRow.id}`}
                  item={item.sectionRow}
                  busy={sectionReview.isPending}
                  onReview={(approve, note) => sectionReview.mutate({ id: item.sectionRow.id, approve, note })}
                />
              );
            }
            const a = item.application;
            return (
            <Card key={a.id} className="space-y-3 p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-bold">{a.business_name}</h2>
                    <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                      القسم المطلوب: {a.requested_section === "we" ? "WE" : "اتصالات"}
                    </p>
                    <Pill
                      tone={
                        a.status === "approved"
                          ? "success"
                          : a.status === "rejected"
                            ? "destructive"
                            : "warning"
                      }
                    >
                      {a.status === "pending"
                        ? "طلب جديد"
                        : a.status === "inviting"
                          ? "قيد تجهيز الحساب"
                          : a.status === "approved"
                            ? "تمت الموافقة"
                            : "مرفوض"}
                    </Pill>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{a.contact_name}</p>
                </div>
                <span className="text-xs text-muted-foreground">
                  {formatDateTime(section === "pending" ? a.created_at : a.reviewed_at)}
                </span>
              </div>

              <div className="grid gap-2 text-sm sm:grid-cols-2">
                <p className="flex items-center gap-2 text-muted-foreground">
                  <Mail className="size-4 shrink-0" />
                  <span dir="ltr" className="truncate">{a.email}</span>
                </p>
                <p className="flex items-center gap-2 text-muted-foreground">
                  <Phone className="size-4 shrink-0" />
                  <span dir="ltr">{a.phone || "لا يوجد هاتف"}</span>
                </p>
              </div>

              {a.notes ? <p className="rounded-xl bg-muted/70 p-3 text-sm leading-6">{a.notes}</p> : null}

              {a.status === "approved" && (
                <div className="space-y-2 border-t pt-3">
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={manageInvite.isPending}
                      onClick={() => manageInvite.mutate({ id: a.id, action: "resend" })}
                    >
                      <Send className="ms-1 size-4" />
                      {manageInvite.isPending ? "جارٍ الإرسال..." : "إعادة إرسال الدعوة"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={manageInvite.isPending}
                      onClick={() => manageInvite.mutate({ id: a.id, action: "copy-link" })}
                    >
                      <Copy className="ms-1 size-4" />
                      {manageInvite.isPending ? "جارٍ تجهيز الرابط..." : "نسخ رابط الدعوة"}
                    </Button>
                  </div>
                  {copiedInviteLink?.id === a.id && (
                    <Input
                      aria-label="رابط الدعوة"
                      readOnly
                      dir="ltr"
                      value={copiedInviteLink.url}
                      onFocus={(event) => event.currentTarget.select()}
                    />
                  )}
                </div>
              )}

              {a.status === "rejected" && a.rejection_reason ? (
                <p className="rounded-xl border border-destructive/20 bg-destructive/5 p-3 text-sm leading-6">
                  <span className="font-semibold text-destructive">سبب الرفض: </span>
                  {a.rejection_reason}
                </p>
              ) : null}

              {a.status === "inviting" && (
                <div className="space-y-2">
                  <p className="rounded-xl bg-amber-500/10 p-3 text-xs text-amber-700">
                    الحساب قيد التجهيز أو يحتاج مراجعة يدوية. افحص حالة الموارد قبل اتخاذ أي إجراء؛ الفحص لا يرسل
                    دعوة ولا يغيّر البيانات.
                  </p>
                  <div className="flex justify-end">
                    <Button size="sm" variant="outline" disabled={inspect.isPending} onClick={() => inspect.mutate(a.id)}>
                      <ScanSearch className="ms-1 size-4" />
                      {inspect.isPending ? "جارٍ الفحص..." : "فحص حالة التجهيز"}
                    </Button>
                  </div>
                  {inspected?.id === a.id && (
                    <div className="rounded-xl border bg-muted/40 p-3 text-xs leading-6">
                      <p className="font-semibold">
                        نتيجة الفحص: {assessmentLabels[inspected.data.assessment] ?? "تحتاج مراجعة"}
                      </p>
                      <p>
                        حالة العملية: {inspected.data.operation?.state ?? "غير مسجلة"} · آخر خطوة:{" "}
                        {inspected.data.operation?.step ?? "—"}
                      </p>
                      <p>
                        مساحة النشاط:{" "}
                        {inspected.data.resources.tenantExists ? "موجودة" : "غير مثبت وجودها"} · الإعدادات:{" "}
                        {inspected.data.resources.tenantSettingsExists ? "موجودة" : "غير مثبتة"}
                      </p>
                      <p>
                        حساب الدعوة:{" "}
                        {inspected.data.resources.invitedUserExists === true
                          ? "موجود"
                          : inspected.data.resources.invitedUserExists === false
                            ? "غير موجود"
                            : "غير محسوم"}{" "}
                        · العضوية: {inspected.data.resources.membershipExists ? "موجودة" : "غير مثبتة"}
                      </p>
                      <p>
                        تسجيل معرّف الدعوة:{" "}
                        {inspected.data.resources.invitationIdentityRecorded ? "مسجل" : "غير مسجل"} · نتائج مطابقة
                        بيانات الطلب: {inspected.data.resources.invitationMetadataMatchCount}
                      </p>
                      <p>
                        فحص حسابات البريد:{" "}
                        {inspected.data.resources.invitationScanComplete
                          ? "اكتمل"
                          : "غير مكتمل أو توقف لوجود أكثر من تطابق"}
                      </p>
                      <p className="mt-1 text-muted-foreground">{inspected.data.note}</p>
                    </div>
                  )}
                </div>
              )}

              {a.status === "pending" && (
                <div className="space-y-3 border-t pt-3">
                  {rejectingId === a.id ? (
                    <div className="space-y-2">
                      <label className="block text-sm font-medium">سبب الرفض (اختياري)</label>
                      <textarea
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        rows={2}
                        maxLength={500}
                        placeholder="اكتب سبب الرفض إن أردت..."
                        className="w-full rounded-lg border bg-background p-3 text-sm outline-none focus:ring-2 focus:ring-primary"
                      />
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={review.isPending}
                          onClick={() => {
                            setRejectingId(null);
                            setRejectReason("");
                          }}
                        >
                          إلغاء
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={review.isPending}
                          onClick={() =>
                            review.mutate({ id: a.id, action: "reject", reason: rejectReason })
                          }
                        >
                          <CircleX className="ms-1 size-4" />
                          {review.isPending ? "جارٍ الرفض..." : "تأكيد الرفض"}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
                      <Button
                        disabled={review.isPending}
                        onClick={() => {
                          if (
                            window.confirm(`تأكيد قبول طلب ${a.business_name} وإنشاء مساحة وإرسال دعوة؟`)
                          ) {
                            review.mutate({ id: a.id, action: "approve" });
                          }
                        }}
                      >
                        <CircleCheck className="ms-1 size-4" /> قبول وإرسال دعوة
                      </Button>
                      <Button
                        variant="outline"
                        className="text-destructive hover:text-destructive"
                        disabled={review.isPending}
                        onClick={() => {
                          setRejectingId(a.id);
                          setRejectReason("");
                        }}
                      >
                        <CircleX className="ms-1 size-4" /> رفض الطلب
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </Card>
            );
          })}
        </div>
      )}

      {allRows.length < count && <ScrollSentinel rearmKey={allRows.length} disabled={applications.isFetching} onLoadMore={() => { if (!applications.isFetching && allRows.length >= (page + 1) * PAGE_SIZE) setPage((value) => value + 1); }} /> }
    </div>
  );
}


function SectionRequestCard({ item, busy, onReview }: { item: any; busy: boolean; onReview: (approve: boolean, note: string) => void }) {
  const [note, setNote] = useState("");
  return (
    <Card className="space-y-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-bold">إضافة قسم {sectionLabel((item.requested_section === "we" ? "we" : "etisalat") as SectionKey)} إلى {item.source_name}</h2>
            <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">طلب إضافة قسم</p>
            <Pill tone={item.status === "approved" ? "success" : item.status === "rejected" ? "destructive" : "warning"}>
              {item.status === "pending" ? "قيد المراجعة" : item.status === "approved" ? "تمت الموافقة" : "مرفوض"}
            </Pill>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">معرّف حساب التاجر: {item.user_id}</p>
        </div>
        <span className="text-xs text-muted-foreground">{formatDateTime(item.created_at)}</span>
      </div>
      {item.merchant_note ? <p className="rounded-xl bg-muted/70 p-3 text-sm leading-6">{item.merchant_note}</p> : null}
      {item.admin_note ? <p className="text-xs text-muted-foreground">ملاحظة الإدارة: {item.admin_note}</p> : null}
      {item.status === "pending" && (
        <div className="space-y-2 border-t pt-3">
          <Textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="ملاحظة اختيارية للتاجر" rows={2} />
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => onReview(true, note)}><CircleCheck className="ms-1 size-4" /> موافقة وإنشاء القسم</Button>
            <Button disabled={busy} variant="destructive" onClick={() => onReview(false, note)}><CircleX className="ms-1 size-4" /> رفض الطلب</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
