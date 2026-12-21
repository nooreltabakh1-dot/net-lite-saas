import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, XCircle, RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { isPlatformOwner } from "@/lib/platform-access";
import { formatDateTime } from "@/lib/rules";
import { sectionLabel, type SectionKey } from "@/lib/section-requests";
import { Card, Loading, EmptyState } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export const Route = createFileRoute("/_authenticated/platform/section-requests")({
  beforeLoad: async () => { if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" }); },
  head: () => ({ meta: [{ title: "طلبات إضافة الأقسام | إدارة المنصة" }] }),
  component: PlatformSectionRequests,
});

function PlatformSectionRequests() {
  const qc = useQueryClient();
  const requests = useQuery({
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
  const review = useMutation({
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
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر مراجعة الطلب"),
  });

  if (requests.isLoading) return <Loading label="جارٍ تحميل طلبات الأقسام..." />;
  if (requests.error) return <p className="rounded-xl border border-destructive/30 p-4 text-sm text-destructive">تعذر تحميل طلبات إضافة الأقسام.</p>;

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex items-center justify-between gap-3">
        <div><h1 className="text-xl font-bold">طلبات إضافة الأقسام</h1><p className="mt-1 text-sm text-muted-foreground">طلبات إضافة الأقسام منفصلة عن طلبات انضمام التجار الجدد.</p></div>
        <Button variant="outline" size="icon" onClick={() => void requests.refetch()} disabled={requests.isFetching} aria-label="تحديث الطلبات"><RefreshCw className={requests.isFetching ? "size-4 animate-spin" : "size-4"} /></Button>
      </div>
      {(requests.data ?? []).length === 0 ? <EmptyState title="لا توجد طلبات" hint="طلبات إضافة الأقسام الجديدة هتظهر هنا." /> : (
        <div className="space-y-3">
          {(requests.data ?? []).map((item: any) => (
            <Card key={item.id} className="space-y-3 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div><p className="font-semibold">إضافة قسم {sectionLabel((item.requested_section === "we" ? "we" : "etisalat") as SectionKey)} إلى {item.source_name}</p><p className="mt-1 text-xs text-muted-foreground">معرّف حساب التاجر: {item.user_id}</p><p className="mt-1 text-xs text-muted-foreground">تاريخ الطلب: {formatDateTime(item.created_at)}</p></div>
                <span className="rounded-full bg-muted px-3 py-1 text-xs">{item.status === "pending" ? "قيد المراجعة" : item.status === "approved" ? "تمت الموافقة" : "مرفوض"}</span>
              </div>
              {item.merchant_note && <p className="rounded-lg bg-muted p-3 text-sm">{item.merchant_note}</p>}
              {item.admin_note && <p className="text-xs text-muted-foreground">ملاحظة الإدارة: {item.admin_note}</p>}
              {item.status === "pending" && <ReviewActions id={item.id} busy={review.isPending} onReview={(approve, note) => review.mutate({ id: item.id, approve, note })} />}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function ReviewActions({ id, busy, onReview }: { id: string; busy: boolean; onReview: (approve: boolean, note: string) => void }) {
  const [note, setNote] = useState("");
  return (
    <div className="space-y-2 border-t pt-3">
      <Textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="ملاحظة اختيارية للتاجر" rows={2} />
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => onReview(true, note)}><CheckCircle2 className="ms-1 size-4" /> موافقة وإنشاء WE</Button>
        <Button disabled={busy} variant="destructive" onClick={() => onReview(false, note)}><XCircle className="ms-1 size-4" /> رفض الطلب</Button>
      </div>
    </div>
  );
}
