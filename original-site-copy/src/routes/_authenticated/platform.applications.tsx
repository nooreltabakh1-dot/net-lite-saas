import { useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowRight, Search, Mail, Phone, CircleCheck, CircleX, RefreshCw, ChevronLeft, ChevronRight, ScanSearch } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getPlatformExcludedApplicationIds, isPlatformOwner } from "@/lib/platform-access";
import { Card, ErrorBox, Loading, EmptyState, Pill } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { notifyMerchantOfApplicationApproval } from "@/lib/push.functions";

export const Route = createFileRoute("/_authenticated/platform/applications")({
  beforeLoad: async () => { if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" }); },
  head: () => ({ meta: [{ title: "طلبات الانضمام | إدارة المنصة" }] }),
  component: PlatformApplications,
});

/** UI sections: pending (new + inviting), approved, rejected */
type Section = "pending" | "approved" | "rejected";
const PAGE_SIZE = 20;

function PlatformApplications() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [section, setSection] = useState<Section>("pending");
  const [page, setPage] = useState(0);
  const [inspected, setInspected] = useState<{ id: string; data: any } | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");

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

  const applications = useQuery({
    queryKey: ["platform-applications", section, search, page],
    queryFn: async () => {
      const excludedApplicationIds = await getPlatformExcludedApplicationIds();
      let query = supabase
        .from("tenant_applications")
        .select("id,business_name,contact_name,email,phone,notes,status,created_at,reviewed_at,rejection_reason", { count: "exact" })
        .order("created_at", { ascending: false });

      if (excludedApplicationIds.length) {
        query = query.not("id", "in", `(${excludedApplicationIds.join(",")})`);
      }

      if (section === "pending") {
        query = query.in("status", ["pending", "inviting"]);
      } else {
        query = query.eq("status", section);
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
          supabase.from("tenant_applications").select("id", { count: "exact", head: true }).eq("status", "approved"),
        ),
        excludedFilter(
          supabase.from("tenant_applications").select("id", { count: "exact", head: true }).eq("status", "rejected"),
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
  });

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

  if (applications.isLoading) return <Loading label="جارٍ تحميل طلبات الانضمام..." />;
  if (applications.error) return <ErrorBox error={applications.error} onRetry={() => void applications.refetch()} />;

  const { rows, count, pendingCount, approvedCount, rejectedCount, totalCount } = applications.data;
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));

  return (
    <div className="space-y-5" dir="rtl">
      <div className="flex items-center justify-between gap-3">
        <div>
          <Link to="/platform" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground">
            <ArrowRight className="size-3" /> الرجوع للنظرة العامة
          </Link>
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

      <div className="flex gap-1 overflow-x-auto rounded-2xl bg-muted p-1">
        {(
          [
            { value: "pending" as const, label: "قيد الانتظار", count: pendingCount },
            { value: "approved" as const, label: "تمت الموافقة", count: approvedCount },
            { value: "rejected" as const, label: "المرفوض", count: rejectedCount },
          ] as const
        ).map((f) => (
          <button
            key={f.value}
            type="button"
            onClick={() => {
              setSection(f.value);
              setPage(0);
              setRejectingId(null);
              setRejectReason("");
            }}
            className={`flex-1 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-semibold ${
              section === f.value ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
            }`}
          >
            {f.label} ({f.count})
          </button>
        ))}
      </div>

      {rows.length === 0 ? (
        <EmptyState title="لا توجد طلبات في هذا القسم" hint="طلبات التجار الجديدة هتظهر هنا." />
      ) : (
        <div className="grid gap-3">
          {rows.map((a) => (
            <Card key={a.id} className="space-y-3 p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-bold">{a.business_name}</h2>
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
                  {new Date(a.created_at).toLocaleString("ar-EG-u-nu-latn")}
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
          ))}
        </div>
      )}

      <div className="flex items-center justify-between rounded-xl border p-3 text-sm">
        <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage((v) => Math.max(0, v - 1))}>
          <ChevronRight className="ms-1 size-4" /> السابق
        </Button>
        <span className="text-muted-foreground">
          صفحة {page + 1} من {pages} · {count} طلب
        </span>
        <Button
          size="sm"
          variant="outline"
          disabled={page + 1 >= pages}
          onClick={() => setPage((v) => Math.min(pages - 1, v + 1))}
        >
          التالي <ChevronLeft className="me-1 size-4" />
        </Button>
      </div>
    </div>
  );
}
