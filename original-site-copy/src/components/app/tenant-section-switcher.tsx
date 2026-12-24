import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { notifyMerchantOfSectionRequestReceived, notifyOwnerOfSectionRequest } from "@/lib/push.functions";
import { resetCurrentTenantIdCache, resolveCurrentTenantId } from "@/lib/tenant-context";
import { invalidateOfflineCustomerScopeResolution, lockOfflineProtection } from "@/lib/offline-customer-cache";
import { hasPendingRequest, sectionLabel, sectionRequestTitle, type SectionKey } from "@/lib/section-requests";
import { SectionBrandLogo } from "@/components/app/section-switcher-bar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";

type Section = { id: string; name: string; slug: string };
type SectionRequestRow = { id: string; status: string; created_at: string; created_tenant_id: string | null; requested_section: string };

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
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuPosition, setMenuPosition] = useState<{ left: number; top: number } | null>(null);
  const [requestFor, setRequestFor] = useState<SectionKey | null>(null);
  const [note, setNote] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const qc = useQueryClient();

  useEffect(() => {
    if (!open) return;

    function handleOutsidePointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) {
        setOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    document.addEventListener("pointerdown", handleOutsidePointerDown);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handleOutsidePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const updateMenuPosition = () => {
      const triggerElement = triggerRef.current;
      if (!triggerElement) return;
      const rect = triggerElement.getBoundingClientRect();
      setMenuPosition({ left: rect.left + rect.width / 2, top: rect.bottom - 10 });
    };
    updateMenuPosition();
    window.addEventListener("resize", updateMenuPosition);
    window.addEventListener("scroll", updateMenuPosition, true);
    return () => {
      window.removeEventListener("resize", updateMenuPosition);
      window.removeEventListener("scroll", updateMenuPosition, true);
    };
  }, [open]);

  const sections = useQuery({
    queryKey: ["tenant-activity-sections"],
    queryFn: async () => {
      const [{ data: userResult, error: userError }, activeId] = await Promise.all([
        supabase.auth.getUser(),
        resolveCurrentTenantId(),
      ]);
      if (userError || !userResult.user) throw userError ?? new Error("انتهت جلسة الدخول");
      if (!activeId) throw new Error("تعذر تحديد النشاط الحالي");
      const { data: memberships, error: membershipsError } = await (supabase as any)
        .from("tenant_memberships").select("tenant_id").eq("user_id", userResult.user.id).eq("status", "active");
      if (membershipsError) throw membershipsError;
      const ids = (memberships ?? []).map((item: { tenant_id: string }) => item.tenant_id);
      const { data: tenants, error: tenantsError } = await (supabase as any)
        .from("tenants").select("id,name,slug").in("id", ids);
      if (tenantsError) throw tenantsError;
      const { data: requests, error: requestsError } = await (supabase as any).from("tenant_section_requests")
        .select("id,status,created_at,created_tenant_id,requested_section").eq("user_id", userResult.user.id)
        .order("created_at", { ascending: false }).limit(20);
      if (requestsError) throw requestsError;
      return {
        activeId: activeId as string,
        sections: (tenants ?? []) as Section[],
        requests: (requests ?? []) as SectionRequestRow[],
      };
    },
    staleTime: 15_000,
    enabled,
  });

  // The new section reuses the merchant's own name and WhatsApp number from the
  // section he is in now, prefilled and still editable before he sends.
  const contact = useQuery({
    queryKey: ["tenant-section-contact", sections.data?.activeId],
    enabled: !!sections.data?.activeId,
    queryFn: async () => {
      const { data: tenant, error } = await (supabase as any).from("tenants").select("name").eq("id", sections.data!.activeId).maybeSingle();
      if (error) throw error;
      const { data: settings, error: settingsError } = await (supabase as any).from("tenant_settings")
        .select("business_name,business_phone").eq("tenant_id", sections.data!.activeId).maybeSingle();
      if (settingsError) throw settingsError;
      return {
        name: String(settings?.business_name || tenant?.name || ""),
        phone: String(settings?.business_phone || ""),
      };
    },
    staleTime: 30_000,
  });

  useEffect(() => {
    if (!requestFor || !contact.data) return;
    setContactName(contact.data.name);
    setContactPhone(contact.data.phone);
  }, [requestFor, contact.data]);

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
  // The section this account is missing: a WE-only merchant asks for Etisalat, everyone else asks for WE.
  const missingKey: SectionKey = hasWe ? "etisalat" : "we";
  const pending = hasPendingRequest(data?.requests, missingKey);
  const approved = (data?.requests ?? []).some((item) => item.requested_section === missingKey && item.status === "approved");
  const approvedButUnavailable = approved && !other;
  const targetIsWe = other ? other.slug.startsWith("we-") : !hasWe;
  const targetLabel = other ? (targetIsWe ? "WE" : "اتصالات") : sectionLabel(missingKey);

  async function switchSection(section: Section) {
    if (busy) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc("set_current_tenant", { p_tenant_id: section.id });
      if (error) throw error;
      resetCurrentTenantIdCache();
      invalidateOfflineCustomerScopeResolution();
      lockOfflineProtection();
      // The access token carries the section id. The switch makes that claim stale
      // server-side; refreshing the session mints a token that names the new section
      // instead of leaving every read on the slow derivation until it expires.
      const { error: refreshError } = await supabase.auth.refreshSession();
      if (refreshError) console.warn("Section switched but the session token was not refreshed", refreshError);
      await qc.invalidateQueries({ queryKey: ["tenant-context"], refetchType: "none" });
      qc.clear();
      window.location.assign("/dashboard");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تبديل القسم");
      setBusy(false);
    }
  }

  async function sendRequest(key: SectionKey, merchantNote: string) {
    if (busy || !data) return;
    setBusy(true);
    try {
      if (!contactName.trim()) throw new Error("اكتب اسم التاجر اللي هيظهر على القسم الجديد.");
      if (!contactPhone.trim()) throw new Error("اكتب رقم واتساب للتواصل قبل إرسال الطلب.");
      const { data: userResult, error: userError } = await supabase.auth.getUser();
      if (userError || !userResult.user) throw userError ?? new Error("انتهت الجلسة");
      const { data: inserted, error } = await (supabase as any).from("tenant_section_requests").insert({
        user_id: userResult.user.id,
        source_tenant_id: data.activeId,
        requested_section: key,
        merchant_note: merchantNote.trim(),
        contact_name: contactName.trim(),
        contact_phone: contactPhone.trim(),
      }).select("id").maybeSingle();
      // A pending request already covers this section; the unique index refuses a second one.
      if (error && error.code !== "23505") throw error;
      if (inserted?.id) {
        try {
          await notifyOwnerOfSectionRequest({ data: { requestId: inserted.id } });
        } catch (notifyError) {
          console.warn("Section request saved but the owner notification could not be sent", notifyError);
        }
        try {
          await notifyMerchantOfSectionRequestReceived({ data: { requestId: inserted.id } });
        } catch (notifyError) {
          console.warn("Section request saved but the merchant confirmation could not be sent", notifyError);
        }
      }
      await qc.invalidateQueries({ queryKey: ["tenant-activity-sections"] });
      toast.success(error ? "الطلب قيد المراجعة بالفعل" : `تم إرسال طلب إضافة قسم ${sectionLabel(key)} للإدارة`);
      setRequestFor(null);
      setNote("");
      setOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إرسال الطلب");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={rootRef} className="relative z-40 inline-flex w-fit">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label="تبديل القسم والحسابات المرتبطة"
        aria-expanded={open}
        aria-controls="tenant-section-switcher-menu"
        title="تبديل القسم والحسابات المرتبطة"
        className={`${buttonClassName ?? "inline-flex size-10 items-center justify-center rounded-full border border-input bg-background text-foreground shadow-sm transition-colors hover:bg-accent"} relative z-10 nl-tenant-section-trigger`}
      >
        {trigger}
        {data && !hasWe && !pending && !approved && (
          <span
            aria-hidden="true"
            className="absolute -end-0.5 -top-0.5 flex size-4 items-center justify-center rounded-full border-2 border-background bg-primary text-primary-foreground shadow-sm"
          >
            <Plus className="size-2.5" />
          </span>
        )}
      </button>

      {menuPosition && createPortal(
      <div
        ref={menuRef}
        id="tenant-section-switcher-menu"
        data-state={open ? "open" : "closed"}
        aria-label="خيارات التبديل"
        aria-hidden={!open}
        role="group"
        style={{ left: menuPosition.left, top: menuPosition.top }}
        className="nl-tenant-section-menu fixed z-[100] flex w-[3.7rem] flex-col items-center gap-1.5 rounded-b-full rounded-t-[1.7rem] border border-t-0 border-white/60 bg-background px-1.5 pb-2 pt-3 text-popover-foreground shadow-xl dark:border-white/10 dark:bg-background"
      >
        <button
          type="button"
          tabIndex={open ? 0 : -1}
          disabled={busy || sections.isLoading || sections.isError || (!other && (hasWe || pending || approved))}
          onClick={() => {
            if (other) void switchSection(other);
            else setRequestFor(missingKey);
          }}
          aria-label={other ? `التبديل إلى ${targetLabel}` : pending ? `طلب إضافة ${targetLabel} قيد المراجعة` : approvedButUnavailable ? `تمت الموافقة على ${targetLabel} لكن القسم غير متاح حاليًا` : `طلب إضافة ${targetLabel}`}
          title={other ? `التبديل إلى ${targetLabel}` : pending ? `طلب إضافة ${targetLabel} قيد المراجعة` : approvedButUnavailable ? `تمت الموافقة على ${targetLabel}، لكن عضوية القسم غير ظاهرة. تواصل مع الإدارة لإكمال التفعيل.` : `طلب إضافة ${targetLabel}`}
          className="nl-tenant-section-menu-item relative flex size-10 shrink-0 items-center justify-center rounded-full border border-border/80 bg-background shadow-sm transition-all hover:scale-105 hover:bg-accent disabled:cursor-not-allowed disabled:opacity-55"
        >
          <SectionBrandLogo brand={targetIsWe ? "we" : "etisalat"} />
          {busy && <span className="absolute inset-0 flex items-center justify-center rounded-full bg-background/75"><Loader2 className="size-4 animate-spin" /></span>}
        </button>
        <button
          type="button"
          tabIndex={open ? 0 : -1}
          disabled={!onOpenLinkedAccounts}
          onClick={() => { setOpen(false); onOpenLinkedAccounts?.(); }}
          aria-label="الحسابات المرتبطة"
          title="الحسابات المرتبطة"
          className="nl-tenant-section-menu-item flex size-10 shrink-0 items-center justify-center rounded-full border border-border/80 bg-background text-primary shadow-sm transition-all hover:scale-105 hover:bg-accent disabled:opacity-50"
        >
          <RefreshCw className="size-[18px] stroke-[2.2]" />
        </button>
      </div>, document.body)}
      <Dialog open={requestFor !== null} onOpenChange={(value) => { if (!value) { setRequestFor(null); setNote(""); } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{requestFor ? sectionRequestTitle(requestFor) : ""}</DialogTitle>
          </DialogHeader>
          {requestFor && pending ? (
            <p className="text-sm text-muted-foreground">طلبك قيد المراجعة عند الإدارة. القسم هيتفتح بعد الموافقة.</p>
          ) : (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold" htmlFor="section-contact-name">اسم التاجر على القسم الجديد</label>
                <Input id="section-contact-name" value={contactName} onChange={(event) => setContactName(event.target.value)} placeholder="اسمك كما يظهر للعملاء" />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold" htmlFor="section-contact-phone">رقم الواتساب للتواصل</label>
                <Input id="section-contact-phone" dir="ltr" inputMode="tel" value={contactPhone} onChange={(event) => setContactPhone(event.target.value)} placeholder="01xxxxxxxxx" />
                {!contactPhone.trim() && <p className="text-xs text-muted-foreground">مفيش رقم محفوظ في قسمك الحالي، اكتبه هنا عشان نقدر نكلمك.</p>}
              </div>
              <p className="text-sm text-muted-foreground">تقدر تكتب ملاحظة توضح سبب الطلب، وهي اختيارية.</p>
              <Textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} placeholder="ملاحظة للإدارة (اختياري)" />
            </>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => { setRequestFor(null); setNote(""); }}>
              إلغاء
            </Button>
            {requestFor && !pending && (
              <Button type="button" disabled={busy || !contactName.trim() || !contactPhone.trim()} onClick={() => void sendRequest(requestFor, note)}>
                إرسال الطلب
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {children}
    </div>
  );
}
