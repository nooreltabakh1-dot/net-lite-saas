import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, Plus, Loader2, UsersRound } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { lockOfflineProtection } from "@/lib/offline-customer-cache";

type Section = { id: string; name: string; slug: string };

type Props = {
  trigger: ReactNode;
  buttonClassName?: string;
  onOpenLinkedAccounts?: () => void;
  children?: ReactNode;
  enabled?: boolean;
};

export function TenantSectionSwitcher({ trigger, buttonClassName, onOpenLinkedAccounts, children, enabled = true }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const sections = useQuery({
    queryKey: ["tenant-activity-sections"],
    queryFn: async () => {
      const [{ data: userResult, error: userError }, { data: activeId, error: activeError }] = await Promise.all([
        supabase.auth.getUser(),
        supabase.rpc("current_tenant_id"),
      ]);
      if (userError || !userResult.user) throw userError ?? new Error("انتهت جلسة الدخول");
      if (activeError || !activeId) throw activeError ?? new Error("تعذر تحديد النشاط الحالي");
      const { data: memberships, error: membershipsError } = await (supabase as any)
        .from("tenant_memberships").select("tenant_id").eq("user_id", userResult.user.id).eq("status", "active");
      if (membershipsError) throw membershipsError;
      const ids = (memberships ?? []).map((item: { tenant_id: string }) => item.tenant_id);
      const { data: tenants, error: tenantsError } = await (supabase as any)
        .from("tenants").select("id,name,slug").in("id", ids);
      if (tenantsError) throw tenantsError;
      const { data: requests, error: requestsError } = await (supabase as any).from("tenant_section_requests")
        .select("id,status,created_at").eq("user_id", userResult.user.id)
        .eq("requested_section", "we").order("created_at", { ascending: false }).limit(1);
      if (requestsError) throw requestsError;
      return {
        activeId: activeId as string,
        sections: (tenants ?? []) as Section[],
        latestRequest: requests?.[0] as { id: string; status: string } | undefined,
      };
    },
    staleTime: 15_000,
    enabled,
  });

  if (!enabled) {
    return (
      <>
        <button
          type="button"
          onClick={onOpenLinkedAccounts}
          aria-label="الحسابات المرتبطة"
          title="الحسابات المرتبطة"
          className={buttonClassName ?? "inline-flex size-10 items-center justify-center rounded-full border border-input bg-background text-foreground shadow-sm transition-colors hover:bg-accent"}
        >
          {trigger}
        </button>
        {children}
      </>
    );
  }

  const data = sections.data;
  const other = data?.sections.find((item) => item.id !== data.activeId);
  const hasWe = data?.sections.some((item) => item.slug.startsWith("we-")) ?? false;
  const pending = data?.latestRequest?.status === "pending";
  const targetLabel = other?.slug.startsWith("we-") ? "WE" : "اتصالات";

  async function switchSection(section: Section) {
    if (busy) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc("set_current_tenant", { p_tenant_id: section.id });
      if (error) throw error;
      lockOfflineProtection();
      qc.clear();
      window.location.assign("/dashboard");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تبديل القسم");
      setBusy(false);
    }
  }

  async function requestWe() {
    if (busy || !data) return;
    setBusy(true);
    try {
      const { data: userResult, error: userError } = await supabase.auth.getUser();
      if (userError || !userResult.user) throw userError ?? new Error("انتهت جلسة الدخول");
      const { error } = await (supabase as any).from("tenant_section_requests").insert({
        user_id: userResult.user.id,
        source_tenant_id: data.activeId,
        requested_section: "we",
        merchant_note: "",
      });
      if (error) throw error;
      await qc.invalidateQueries({ queryKey: ["tenant-activity-sections"] });
      toast.success("تم إرسال طلب إضافة قسم WE للإدارة");
      setOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إرسال الطلب");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative z-40">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label="تبديل القسم والحسابات المرتبطة"
        aria-expanded={open}
        title="تبديل القسم والحسابات المرتبطة"
        className={`${buttonClassName ?? "inline-flex size-10 items-center justify-center rounded-full border border-input bg-background text-foreground shadow-sm transition-colors hover:bg-accent"} relative`}
      >
        {trigger}
        {data && !hasWe && !pending && (
          <span
            aria-hidden="true"
            className="absolute -end-0.5 -top-0.5 flex size-4 items-center justify-center rounded-full border-2 border-background bg-primary text-primary-foreground shadow-sm"
          >
            <Plus className="size-2.5" />
          </span>
        )}
      </button>
      {open && (
        <div className="absolute start-0 top-full mt-2 min-w-48 rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-xl">
          {sections.isLoading ? (
            <div className="flex items-center gap-2 px-3 py-2.5 text-xs text-muted-foreground"><Loader2 className="size-4 animate-spin" /> جارٍ تحميل الأقسام...</div>
          ) : sections.isError || !data ? (
            <div className="px-3 py-2.5 text-xs text-muted-foreground">تعذر تحميل الأقسام حاليًا.</div>
          ) : other ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void switchSection(other)}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-sm hover:bg-accent disabled:opacity-50"
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4 opacity-50" />}
              الانتقال إلى {targetLabel}
            </button>
          ) : !hasWe && !pending ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void requestWe()}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-sm hover:bg-accent disabled:opacity-50"
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <span className="flex size-6 items-center justify-center rounded-full border border-primary/40 bg-primary/10 text-primary"><Plus className="size-4" /></span>}
              طلب إضافة WE
            </button>
          ) : pending ? (
            <div className="px-3 py-2.5 text-xs text-muted-foreground">طلب WE قيد المراجعة</div>
          ) : (
            <div className="px-3 py-2.5 text-xs text-muted-foreground">لا توجد أقسام أخرى</div>
          )}
          <div className="my-1 border-t" />
          <button
            type="button"
            onClick={() => { setOpen(false); onOpenLinkedAccounts?.(); }}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-sm hover:bg-accent"
          >
            <UsersRound className="size-4" />
            الحسابات المرتبطة
            <ChevronDown className="ms-auto size-3 -rotate-90 opacity-50" />
          </button>
        </div>
      )}
      {children}
    </div>
  );
}
