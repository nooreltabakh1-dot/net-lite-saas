import { useEffect, useMemo, useState } from "react";
import { createFileRoute, redirect, useLocation, useNavigate, Link, Outlet } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Upload, RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { resolveCurrentTenantId } from "@/lib/tenant-context";
import { Card, ErrorBox, Loading, Pill } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { notifyOwnerOfSubscriptionRequest } from "@/lib/push.functions";
import { formatDate } from "@/lib/rules";
import { isPlatformOwner } from "@/lib/platform-access";

export const Route = createFileRoute("/_authenticated/subscription")({
  beforeLoad: async () => {
    // The platform owner is not a merchant and must never enter merchant billing.
    if (await isPlatformOwner()) throw redirect({ to: "/platform" });
  },
  head: () => ({ meta: [{ title: "اشتراك المنصة | Net Lite" }] }),
  component: MerchantPlatformSubscription,
});

const db = supabase as any;
const money = (n: number) => new Intl.NumberFormat("ar-EG-u-nu-latn", { maximumFractionDigits: 2 }).format(n) + " جنيه";
const date = (v?: string | null) => v ? formatDate(v) : "—";
const daysLeft = (v?: string | null) => v ? Math.max(0, Math.ceil((new Date(v).getTime() - Date.now()) / 86400000)) : 0;


const PROOF_DRAFT_DB = "net-lite-subscription-proof-drafts";
const PROOF_DRAFT_STORE = "proofs";

function openProofDraftDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("تخزين الملفات غير متاح في هذا المتصفح"));
      return;
    }
    const request = indexedDB.open(PROOF_DRAFT_DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PROOF_DRAFT_STORE)) {
        db.createObjectStore(PROOF_DRAFT_STORE, { keyPath: "key" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("تعذر فتح تخزين إثبات الدفع"));
  });
}

async function saveProofDraft(key: string, file: File): Promise<void> {
  const db = await openProofDraftDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PROOF_DRAFT_STORE, "readwrite");
      tx.objectStore(PROOF_DRAFT_STORE).put({ key, file });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("تعذر حفظ صورة الإثبات"));
      tx.onabort = () => reject(tx.error ?? new Error("تم إلغاء حفظ صورة الإثبات"));
    });
  } finally { db.close(); }
}

async function readProofDraft(key: string): Promise<File | null> {
  const db = await openProofDraftDb();
  try {
    return await new Promise<File | null>((resolve, reject) => {
      const tx = db.transaction(PROOF_DRAFT_STORE, "readonly");
      const request = tx.objectStore(PROOF_DRAFT_STORE).get(key);
      request.onsuccess = () => {
        const value = request.result?.file;
        resolve(value instanceof Blob ? new File([value], value instanceof File ? value.name : "payment-proof", { type: value.type }) : null);
      };
      request.onerror = () => reject(request.error ?? new Error("تعذر استعادة صورة الإثبات"));
    });
  } finally { db.close(); }
}

async function removeProofDraft(key: string): Promise<void> {
  const db = await openProofDraftDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PROOF_DRAFT_STORE, "readwrite");
      tx.objectStore(PROOF_DRAFT_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("تعذر حذف نسخة إثبات الدفع"));
      tx.onabort = () => reject(tx.error ?? new Error("تم إلغاء حذف نسخة إثبات الدفع"));
    });
  } finally { db.close(); }
}

export function MerchantPlatformSubscription() {
  const navigate = useNavigate();
  const openRequestPage = (mode: string) => navigate({ to: "/subscription/request", search: { mode } as any });
  const location = useLocation();
  const requestPage = location.pathname.endsWith("/request");
  const requestMode = (location.search as Record<string, string | undefined>)["mode"] ?? null;
  const qc = useQueryClient();
  const [capacity, setCapacity] = useState("");
  const [step, setStep] = useState<1 | 2 | 3>(requestPage ? 2 : 1);
  const [actionChoice, setActionChoice] = useState(false);
  // Both routes intentionally share this component. Reset the wizard whenever
  // navigation crosses between the overview and request routes so stale steps
  // cannot leak back into the overview after Back navigation.
  useEffect(() => {
    setStep(requestPage ? 2 : 1);
  }, [location.pathname, requestPage]);
  const [methodId, setMethodId] = useState("");
  const [transferFrom, setTransferFrom] = useState("");
  const [bankTransfer, setBankTransfer] = useState(false);
  // Keep the selected File locally and upload it only when the request is submitted.
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string | null>(null);
  const [proofUploading, setProofUploading] = useState(false);
  const [proofUploadError, setProofUploadError] = useState("");
  const [notes, setNotes] = useState("");
  const [draftReady, setDraftReady] = useState(false);
  const tenant = useQuery({ queryKey: ["platform-subscription-tenant"], queryFn: async () => {
    const data = await resolveCurrentTenantId();
    if (!data) throw new Error("تعذر تحديد حساب التاجر الحالي");
    return data;
  }, staleTime: 5 * 60_000 });
  const draftKey = tenant.data ? `net-lite-subscription-request:${tenant.data}` : null;
  // Save text fields for this browser tab. The selected file stays in memory,
  // matching the original invoice flow; it must be reselected after a full reload.
  useEffect(() => {
    if (!draftKey || !requestPage || draftReady) return;
    let cancelled = false;
    const restoreDraft = async () => {
      try {
        const raw = sessionStorage.getItem(draftKey);
        if (raw) {
          const draft = JSON.parse(raw) as { capacity?: string; transferFrom?: string; notes?: string; step?: 2 | 3 };
          if (typeof draft.capacity === "string") setCapacity(draft.capacity);
          if (typeof draft.transferFrom === "string") setTransferFrom(draft.transferFrom);
          if (typeof draft.notes === "string") setNotes(draft.notes);
          if (draft.step === 2 || draft.step === 3) setStep(draft.step);
        }
        const savedFile = await readProofDraft(draftKey);
        if (!cancelled && savedFile) setProofFile(savedFile);
      } catch (error) {
        console.warn("Could not restore subscription request draft", error);
      } finally {
        if (!cancelled) setDraftReady(true);
      }
    };
    void restoreDraft();
    return () => { cancelled = true; };
  }, [draftKey, requestPage, draftReady]);

  useEffect(() => {
    if (!draftKey || !requestPage || !draftReady) return;
    try { sessionStorage.setItem(draftKey, JSON.stringify({ capacity, transferFrom, notes, step })); }
    catch (error) { console.warn("Could not persist subscription request draft", error); }
  }, [draftKey, requestPage, draftReady, capacity, transferFrom, notes, step]);

  useEffect(() => {
    if (!proofFile) { setProofPreviewUrl(null); return; }
    const localUrl = URL.createObjectURL(proofFile);
    setProofPreviewUrl(localUrl);
    return () => URL.revokeObjectURL(localUrl);
  }, [proofFile]);

  function handleProofSelection(file: File | null) {
    setProofUploadError("");
    if (!file) return;
    const extension = file.name.split(".").pop()?.toLowerCase() || "";
    const mimeByExtension: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
    const contentType = ["image/jpeg", "image/png", "image/webp"].includes(file.type) ? file.type : mimeByExtension[extension];
    if (!contentType) { setProofUploadError("نوع الملف غير مدعوم. استخدم صورة JPG أو PNG أو WEBP."); return; }
    if (file.size > 5 * 1024 * 1024) { setProofUploadError("حجم الملف أكبر من 5 ميجابايت."); return; }
    setProofFile(file);
    if (draftKey) {
      void saveProofDraft(draftKey, file).catch((error) => {
        console.warn("Could not persist selected subscription proof", error);
        setProofUploadError("الصورة مختارة، لكن تعذر حفظ نسخة احتياطية منها. خليك في الصفحة لحد إرسال الطلب.");
      });
    }
  }

  function removeSelectedProof() {
    setProofFile(null);
    setProofUploadError("");
    if (draftKey) void removeProofDraft(draftKey).catch((error) => console.warn("Could not remove saved subscription proof", error));
  }

  const testTenant = useQuery({ queryKey: ["platform-test-tenant", tenant.data], enabled: !!tenant.data, queryFn: async () => {
    const { data, error } = await supabase.rpc("is_platform_test_tenant");
    if (error) throw error;
    return data === true;
  }, staleTime: 5 * 60_000 });
  const plans = useQuery({ queryKey: ["merchant-platform-plans"], enabled: !!tenant.data, queryFn: async () => {
    const { data, error } = await db.from("platform_plans")
      .select("id,name,customer_limit,monthly_price,annual_paid_months")
      .eq("is_active", true).order("sort_order");
    if (error) throw error;
    return (data ?? []) as any[];
  }, staleTime: 5 * 60_000 });
  const platformBillingSettings = useQuery({ queryKey: ["platform-billing-settings"], enabled: !!tenant.data, queryFn: async () => {
    const { data, error } = await db.from("platform_billing_settings")
      .select("price_per_customer,discount_percent,discount_audience,discount_started_at,free_mode")
      .eq("id", true).single();
    if (error) throw error;
    return data;
  }, staleTime: 15_000 });
  const merchantCreatedAt = useQuery({ queryKey: ["merchant-created-at", tenant.data], enabled: !!tenant.data, queryFn: async () => {
    const { data, error } = await db.from("tenants").select("created_at").eq("id", tenant.data).single();
    if (error) throw error;
    return data?.created_at as string | null;
  }, staleTime: 5 * 60_000 });
  const subscription = useQuery({ queryKey: ["merchant-platform-subscription"], enabled: !!tenant.data && testTenant.data !== true, queryFn: async () => {
    const { data, error } = await db.from("platform_subscriptions").select("*").eq("tenant_id", tenant.data).maybeSingle();
    if (error) throw error;
    return data;
  }, staleTime: 15_000 });
  const methods = useQuery({ queryKey: ["platform-payment-methods", "active"], enabled: testTenant.data === false, queryFn: async () => {
    const { data, error } = await db.from("platform_payment_methods").select("*").eq("is_active", true).order("sort_order").limit(1);
    if (error) throw error;
    return data ?? [];
  }, staleTime: 30_000 });
  const requests = useQuery({ queryKey: ["merchant-subscription-requests", tenant.data], enabled: !!tenant.data && testTenant.data !== true, queryFn: async () => {
    const { data, error } = await db.from("platform_subscription_requests").select("*").eq("tenant_id", tenant.data).order("created_at", { ascending: false }).limit(2);
    if (error) throw error;
    return data ?? [];
  }, staleTime: 15_000 });
  // The history list is intentionally limited to two rows; check pending state
  // independently so an older pending request cannot be hidden by newer rows.
  const pendingRequest = useQuery({ queryKey: ["merchant-pending-subscription-request", tenant.data], enabled: !!tenant.data && testTenant.data !== true, queryFn: async () => {
    const { count, error } = await db.from("platform_subscription_requests")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenant.data)
      .eq("status", "pending");
    if (error) throw error;
    return (count ?? 0) > 0;
  }, staleTime: 15_000 });
  // A scheduled plan/term change: the merchant pays when he requests it, and the new
  // plan starts when the current paid period ends. This card must always say paid and
  // waiting for its date, never that the new plan is already active.
  const scheduledChange = useQuery({ queryKey: ["merchant-scheduled-change", tenant.data], enabled: !!tenant.data && testTenant.data !== true, queryFn: async () => {
    const { data, error } = await db.from("platform_subscription_changes").select("*").eq("tenant_id", tenant.data).in("status", ["pending", "approved"]).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    return data;
  }, staleTime: 15_000 });
  const scheduledPlan = useQuery({ queryKey: ["merchant-scheduled-change-plan", scheduledChange.data?.target_plan_id], enabled: !!scheduledChange.data?.target_plan_id, queryFn: async () => {
    const { data, error } = await db.from("platform_plans").select("id,name,customer_limit").eq("id", scheduledChange.data!.target_plan_id).maybeSingle();
    if (error) throw error;
    return data;
  }, staleTime: 60_000 });
  const cancelScheduledChange = useMutation({
    mutationFn: async () => {
      const id = scheduledChange.data?.id;
      if (!id) throw new Error("لا يوجد طلب تغيير مجدول.");
      const { data, error } = await db.from("platform_subscription_changes").update({ status: "cancelled" }).eq("id", id).select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("تعذر إلغاء الطلب. حدّث الصفحة وحاول مرة أخرى.");
    },
    onSuccess: () => {
      toast.success("تم إلغاء طلب تغيير الباقة.");
      void qc.invalidateQueries({ queryKey: ["merchant-scheduled-change"] });
      void qc.invalidateQueries({ queryKey: ["merchant-platform-subscription"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "تعذر إلغاء طلب تغيير الباقة"),
  });
  const customers = useQuery({ queryKey: ["merchant-customer-count", tenant.data], enabled: !!tenant.data && testTenant.data !== true, queryFn: async () => {
    const { count, error } = await supabase.from("customers").select("id", { count: "exact", head: true }).neq("status", "archived");
    if (error) throw error;
    return count ?? 0;
  }, staleTime: 30_000 });
  useEffect(() => {
    const configuredMethod = methods.data?.[0];
    setMethodId(configuredMethod?.id ?? "");
    setBankTransfer(configuredMethod?.method_type === "bank");
  }, [methods.data]);
  const selectedMethod = methods.data?.[0] ?? null;
  const current = subscription.data;
  const expired = current?.status === "expired" || (current?.status === "active" && !!current?.ends_at && new Date(current.ends_at).getTime() <= Date.now());
  const active = current?.status === "active" && current.ends_at && new Date(current.ends_at).getTime() > Date.now();
  const trialActive = current?.status === "free" && !!current?.trial_ends_at && new Date(current.trial_ends_at).getTime() > Date.now();
  const trialEnded = current?.status === "free" && !!current?.trial_ends_at && new Date(current.trial_ends_at).getTime() <= Date.now();
  const trialHoursLeft = trialActive ? Math.max(1, Math.ceil((new Date(current!.trial_ends_at!).getTime() - Date.now()) / 3600000)) : 0;
  const graceDaysLeft = expired && current?.ends_at ? Math.max(0, Math.ceil((new Date(current.ends_at).getTime() + 30 * 86400000 - Date.now()) / 86400000)) : 0;
  const graceRenewal = expired && graceDaysLeft > 0;
  const limit = expired ? Number(current?.customer_limit ?? 10) : active ? Number(current.customer_limit) : 10;
  const unitPrice = Number(platformBillingSettings.data?.price_per_customer ?? 1);
  const configuredDiscount = Number(platformBillingSettings.data?.discount_percent ?? 0);
  const audience = platformBillingSettings.data?.discount_audience ?? "none";
  const merchantIsNew = !!merchantCreatedAt.data && !!platformBillingSettings.data?.discount_started_at &&
    new Date(merchantCreatedAt.data).getTime() >= new Date(platformBillingSettings.data.discount_started_at).getTime();
  const discountApplies = configuredDiscount > 0 && (
    audience === "all" || (audience === "new" && merchantIsNew) || (audience === "existing" && !merchantIsNew)
  );
  const effectiveDiscount = discountApplies ? configuredDiscount : 0;
  const discountFactor = 1 - effectiveDiscount / 100;
  const currentPlan = (plans.data ?? []).find((plan: any) => plan.id === current?.plan_id) ?? null;
  const currentPlanRate = currentPlan && Number(currentPlan.customer_limit) > 0 ? Number(currentPlan.monthly_price) / Number(currentPlan.customer_limit) : 0;
  const currentMonthlyPrice = active || expired
    ? Math.round((currentPlan
      ? Number(currentPlan.monthly_price) + Math.max(0, limit - Number(currentPlan.customer_limit)) * currentPlanRate
      : limit * unitPrice) * discountFactor * 100) / 100
    : 0;
  const left = active ? daysLeft(current.ends_at) : 0;
  const pending = pendingRequest.data === true;
  const minimumCapacity = Math.max(10, customers.data ?? 0, active ? limit : 10);
  const renewalCapacityLocked = (active && requestMode === "early_renew") || (graceRenewal && requestMode === "renew");
  const isCapacityIncrease = active && requestMode === "upgrade";
  const capacityInputValue = renewalCapacityLocked ? String(limit) : capacity;
  const parsedCapacity = capacityInputValue.trim() === "" ? null : Number(capacityInputValue);
  const capacityValid = renewalCapacityLocked || (isCapacityIncrease
    ? parsedCapacity !== null && Number.isInteger(parsedCapacity) && parsedCapacity >= 1
    : parsedCapacity !== null && Number.isInteger(parsedCapacity) && parsedCapacity >= minimumCapacity);
  const chosen = renewalCapacityLocked ? limit : isCapacityIncrease
    ? limit + (capacityValid && parsedCapacity !== null ? parsedCapacity : 0)
    : capacityValid && parsedCapacity !== null ? parsedCapacity : minimumCapacity;
  const totalDays = active && current?.starts_at && current?.ends_at ? Math.max(1, (new Date(current.ends_at).getTime() - new Date(current.starts_at).getTime()) / 86400000) : 30;
  const exactDaysLeft = active && current?.ends_at ? Math.max(0, (new Date(current.ends_at).getTime() - Date.now()) / 86400000) : 0;
  const baseAmount = useMemo(() => {
    if (active && chosen > limit) return Math.round((chosen - limit) * exactDaysLeft / totalDays * 100) / 100;
    return chosen;
  }, [active, chosen, limit, exactDaysLeft, totalDays]);
  const amount = useMemo(
    () => Math.round(baseAmount * unitPrice * discountFactor * 100) / 100,
    [baseAmount, unitPrice, discountFactor],
  );
  const kind = requestMode === "subscribe" ? "subscribe" : requestMode === "early_renew" ? "early_renew" : requestMode === "renew" ? "renew" : active ? (chosen > limit ? "upgrade" : "early_renew") : expired ? "renew" : "subscribe";
  const request = useMutation({
    mutationFn: async () => {
      if (!tenant.data) throw new Error("تعذر تحديد حساب التاجر");
      if (kind === "renew" && !graceRenewal) throw new Error("انتهت مهلة التجديد البالغة 30 يومًا. انتظر اكتمال الرجوع للخطة المجانية ثم قدم طلب اشتراك جديد.");
      if (!methodId) throw new Error("اختر طريقة الدفع");
      if (!proofFile) throw new Error("اختار صورة إثبات التحويل الأول.");
      if (!transferFrom.trim()) throw new Error(bankTransfer ? "اكتب رقم الحساب البنكي الذي تم التحويل منه" : "اكتب رقم الهاتف الذي تم التحويل منه");
      if (!tenant.data) throw new Error("تعذر تحديد حساب التاجر");

      const user = await supabase.auth.getUser();
      if (!user.data.user) throw new Error("انتهت الجلسة؛ سجّل الدخول مرة أخرى");

      // Same sequence as invoice images: upload the selected File on submit,
      // then store its tenant-scoped private Storage path with the request.
      setProofUploading(true);
      setProofUploadError("");
      const extension = (proofFile.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
      const mimeByExtension: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
      const contentType = ["image/jpeg", "image/png", "image/webp"].includes(proofFile.type) ? proofFile.type : mimeByExtension[extension];
      if (!contentType) throw new Error("نوع الملف غير مدعوم.");
      const storagePath = tenant.data + "/" + crypto.randomUUID() + "." + extension;
      const upload = await supabase.storage.from("platform-subscription-proofs").upload(storagePath, proofFile, { upsert: false, contentType });
      if (upload.error) throw new Error("تعذر رفع الصورة: " + upload.error.message);

      const inserted = await db.from("platform_subscription_requests").insert({
        tenant_id: tenant.data,
        requested_by: user.data.user.id,
        request_type: kind,
        requested_customer_limit: chosen,
        payment_method_id: methodId,
        transfer_from: transferFrom.trim(),
        is_bank_transfer: bankTransfer,
        proof_path: storagePath,
        merchant_note: notes.trim(),
      }).select("id").single();
      if (inserted.error) {
        // PostgreSQL explicitly rejected this request (for example, an existing
        // pending request); remove only this newly uploaded, unreferenced file.
        if (inserted.error.code === "23505") {
          const cleanup = await supabase.storage.from("platform-subscription-proofs").remove([storagePath]);
          if (cleanup.error) console.warn("Could not remove rejected subscription proof", cleanup.error);
          setProofFile(null);
          if (draftKey) await removeProofDraft(draftKey).catch((error) => console.warn("Could not remove rejected subscription proof draft", error));
          throw new Error("لديك بالفعل طلب اشتراك أو تجديد قيد المراجعة. انتظر قرار الإدارة قبل إرسال طلب جديد.");
        }
        // For an ambiguous network/database error, retain the object. The insert
        // may have committed and the orphan sweeper will only remove unreferenced files.
        throw inserted.error;
      }
      try { await notifyOwnerOfSubscriptionRequest({ data: { requestId: inserted.data.id } }); }
      catch (notificationError) { console.warn("Could not notify platform owner about subscription request", notificationError); }
      return inserted.data;
    },
    onSuccess: () => {
      setProofUploading(false);
      toast.success("تم إرسال طلب الاشتراك. ستراجعه إدارة المنصة قبل التفعيل.");
      setProofFile(null); setProofPreviewUrl(null);
      if (draftKey) void removeProofDraft(draftKey).catch((error) => console.warn("Could not clear submitted subscription proof draft", error));
      setNotes(""); setTransferFrom("");
      if (draftKey) {
        try { sessionStorage.removeItem(draftKey); }
        catch (error) { console.warn("Could not clear subscription request draft", error); }
      }
      void qc.invalidateQueries({ queryKey: ["merchant-subscription-requests", tenant.data] });
      void qc.invalidateQueries({ queryKey: ["merchant-pending-subscription-request", tenant.data] });
      if (requestPage) navigate({ to: "/subscription" });
    },
    onError: (e) => { setProofUploading(false); toast.error(e instanceof Error ? e.message : "تعذر إرسال طلب الاشتراك"); },
  });

  if (tenant.isLoading || testTenant.isLoading || platformBillingSettings.isLoading || merchantCreatedAt.isLoading) return <Loading label="جارٍ تحديد نوع الخطة..." />;
  if (tenant.error) return <ErrorBox error={tenant.error} onRetry={() => void tenant.refetch()} />;
  if (testTenant.error) return <ErrorBox error={testTenant.error} onRetry={() => void testTenant.refetch()} />;
  if (platformBillingSettings.error) return <ErrorBox error={platformBillingSettings.error} onRetry={() => void platformBillingSettings.refetch()} />;
  if (merchantCreatedAt.error) return <ErrorBox error={merchantCreatedAt.error} onRetry={() => void merchantCreatedAt.refetch()} />;
  if (testTenant.data === true) return <div className="space-y-5" dir="rtl">
    <div><h1 className="text-2xl font-bold">الخطة التجريبية</h1><p className="mt-1 text-sm text-muted-foreground">حساب مخصص لاختبار تحديثات Net Lite قبل تعميمها.</p></div>
    <Card className="space-y-4 border-primary/30 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2"><h2 className="font-bold">حالة الحساب</h2><Pill tone="success">حساب اختبار مستقل</Pill></div>
      <div className="rounded-xl bg-primary/10 p-4"><p className="text-lg font-bold">الخطة التجريبية</p><p className="mt-1 text-sm text-muted-foreground">مفتوحة بلا حد أقصى للعملاء، وبدون رسوم أو تجديد أو طلبات دفع.</p></div>
      <ul className="space-y-2 text-sm"><li>✓ حد العملاء غير محدود.</li><li>✓ لا يوجد اشتراك مدفوع أو تاريخ انتهاء.</li><li>✓ لا تُنشأ طلبات دفع أو تجديد لهذا الحساب.</li><li>✓ مخصص لاختبار الميزات والتحديثات الجديدة.</li></ul>
      <p className="text-xs text-muted-foreground">بيانات هذا الحساب تظل خاصة به، ولا تختلط ببيانات حسابات التجار الأخرى.</p>
    </Card>
  </div>;
  if (platformBillingSettings.data?.free_mode === true) return <div className="space-y-5" dir="rtl">
    <div><h1 className="text-2xl font-bold">المنصة مجانية بالكامل</h1><p className="mt-1 text-sm text-muted-foreground">إدارة المنصة فعّلت وضع المجانية الشاملة لجميع التجار.</p></div>
    <Card className="space-y-3 border-emerald-500/40 bg-emerald-500/[0.04] p-4 sm:p-5">
      <Pill tone="success">كل المميزات مفتوحة</Pill>
      <p className="text-lg font-bold">حسابك متاح بالكامل بدون اشتراك أو رسوم.</p>
      <ul className="space-y-2 text-sm"><li>✓ كل المميزات المتقدمة متاحة.</li><li>✓ لا يوجد حد أقصى لعدد العملاء.</li><li>✓ لا توجد طلبات دفع أو تجديد أثناء فترة المجانية.</li><li>✓ مدد الاشتراكات السابقة محفوظة ومتوقفة مؤقتًا، وتُستكمل عند انتهاء وضع المجانية.</li></ul>
      <p className="text-xs text-muted-foreground">لن يتم حذف بياناتك أو تغيير سجلات اشتراكك أو مدفوعاتك السابقة.</p>
    </Card>
  </div>;
    if (subscription.isLoading || requests.isLoading || pendingRequest.isLoading || methods.isLoading || customers.isLoading) return <Loading label="جارٍ تحميل بيانات الاشتراك..." />;
  if (subscription.error) return <ErrorBox error={subscription.error} onRetry={() => void subscription.refetch()} />;
  if (requests.error) return <ErrorBox error={requests.error} onRetry={() => void requests.refetch()} />;
  if (pendingRequest.error) return <ErrorBox error={pendingRequest.error} onRetry={() => void pendingRequest.refetch()} />;
  if (methods.error) return <ErrorBox error={methods.error} onRetry={() => void methods.refetch()} />;
  if (customers.error) return <ErrorBox error={customers.error} onRetry={() => void customers.refetch()} />;
  // /subscription/request is a child route, so this page is its layout. Without
  // this the request wizard below would render instead of the child route.
  if (requestPage) return <Outlet />;
  if (actionChoice) return <div dir="rtl" className="mx-auto max-w-xl space-y-4 py-6">
    <div className="flex items-center justify-between gap-3"><h1 className="text-xl font-extrabold">إيه اللي عايز تعمله؟</h1><Button type="button" variant="ghost" size="sm" onClick={() => setActionChoice(false)}>رجوع</Button></div>
    <button type="button" className="w-full rounded-2xl border border-input bg-card p-4 text-start shadow-sm transition-colors hover:border-primary/40" onClick={() => { setActionChoice(false); navigate({ to: "/subscription/request", search: { mode: "change" } as any }); }}>
      <span className="block font-bold">تغيير الباقة</span>
      <span className="mt-1 block text-sm text-muted-foreground">تنتقل لباقة أو مدة تانية، وتبدأ أول ما الفترة الحالية تخلص. بتدفع دلوقتي، وباقتك الحالية تفضل زي ما هي لحد الميعاد.</span>
    </button>
    <button type="button" className="w-full rounded-2xl border border-input bg-card p-4 text-start shadow-sm transition-colors hover:border-primary/40" onClick={() => { setActionChoice(false); openRequestPage("early_renew"); }}>
      <span className="block font-bold">تجديد مبكر</span>
      <span className="mt-1 block text-sm text-muted-foreground">تجدد باقتك الحالية بنفس السعة قبل ما الفترة الحالية تخلص.</span>
    </button>
  </div>;
  const pct = active ? Math.min(100, Math.max(0, Math.round((1 - left / totalDays) * 100))) : 0;
  return <div className="space-y-5" dir="rtl">
    {!requestPage && <div className="mb-2 flex justify-start"><Link to="/dashboard" className="text-sm font-medium text-muted-foreground transition-colors hover:text-foreground">→ الرجوع للرئيسية</Link></div>}
    <div><h1 className="text-2xl font-bold">اشتراك المنصة</h1><p className="mt-1 text-sm text-muted-foreground">تابع عدد العملاء المسموح به وموعد انتهاء اشتراكك وطلبات الدفع.</p></div>
    {!requestPage && <Card className={`space-y-4 border p-4 sm:p-5 ${active ? "border-emerald-500/50" : expired ? "border-destructive/50" : trialActive ? "border-primary/50" : trialEnded ? "border-amber-500/50" : "border-input"} bg-card`}>
      <div className="flex items-center justify-between gap-2"><h2 className="font-bold">حالة اشتراكك</h2>{active && <span className="rounded-full border border-input bg-muted/40 px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">{current?.term === "annual" ? "سنوي" : "شهري"}</span>}<Pill tone={active ? "success" : expired ? "destructive" : "warning"}>{active ? "اشتراك مدفوع نشط" : expired ? "اشتراك منتهي" : trialActive ? "تجربة مجانية نشطة" : trialEnded ? "انتهت التجربة المجانية" : "الخطة المجانية"}</Pill></div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-input/70 bg-muted/30 p-3"><p className="text-xs text-muted-foreground">نوع الباقة</p><p className="mt-1 text-lg font-bold">{active ? (currentPlan?.name ?? "مدفوعة") : expired ? "منتهية" : trialActive ? "تجربة مجانية" : "مجانية"}</p></div>
        <div className="rounded-xl border border-input/70 bg-muted/30 p-3"><p className="text-xs text-muted-foreground">الحد المسموح للعملاء</p><p className="mt-1 text-2xl font-bold">{limit}</p></div>
        <div className="rounded-xl border border-input/70 bg-muted/30 p-3"><p className="text-xs text-muted-foreground">العملاء الذين أضفتهم</p><p className="mt-1 text-2xl font-bold">{customers.data ?? 0}</p></div>
        <div className="rounded-xl border border-input/70 bg-muted/30 p-3"><p className="text-xs text-muted-foreground">سعر اشتراكك شهريًا</p><p className="mt-1 text-2xl font-bold">{money(currentMonthlyPrice)}</p><p className="text-xs text-muted-foreground">{active || expired ? (currentPlan ? `${currentPlan.name} · ${limit} عميل` : `${limit} عميل × ${money(unitPrice)}`) + (effectiveDiscount ? ` بعد خصم ${effectiveDiscount}%` : "") : "الخطة المجانية"}</p></div>
      </div>
      {active ? <>
        <div className="flex items-center justify-between"><span className="text-sm font-semibold">الوقت المتبقي</span><strong className={left <= 5 ? "text-destructive" : "text-primary"}>{left} يوم</strong></div>
        <div className="h-3 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-all" style={{ width: pct + "%" }} /></div>
        <div className="flex justify-between text-xs text-muted-foreground"><span>البداية: {date(current.starts_at)}</span><span>الانتهاء: {date(current.ends_at)}</span></div>
      </> : trialActive ? <div className="rounded-xl border border-primary/20 bg-primary/10 p-3 text-sm"><p className="font-semibold">كل المزايا المتقدمة مفتوحة لك خلال التجربة المجانية لمدة 5 أيام.</p><p className="mt-1">متبقي تقريبًا {trialHoursLeft} ساعة على انتهاء التجربة. خلال الفترة دي تقدر تستخدم جميع مزايا النظام، مع حد أقصى 10 عملاء.</p></div> : trialEnded ? <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-3 text-sm"><p className="font-semibold text-amber-800 dark:text-amber-300">انتهت تجربتك المجانية لمدة 5 أيام، وانتقلت تلقائيًا إلى الخطة المجانية.</p><p className="mt-1 text-muted-foreground">هتفضل المزايا الأساسية متاحة لك، بحد أقصى 10 عملاء. ولو عندك أكتر من 10 عملاء، بياناتهم هتفضل محفوظة ومش هتتحذف؛ لكن مش هتقدر تضيف عملاء جدد لحد ما ترجع للحد المجاني. المساعد الذكي وربط واتساب وإصدار الفواتير تلقائيًا والمزايا المتقدمة هتتوقف بعد انتهاء التجربة، وتقدر ترجع تستخدمها عند الاشتراك في الخطة المدفوعة. مش هيتم خصم أي مبلغ تلقائيًا.</p></div> : <p className="text-sm text-muted-foreground">الخطة المجانية تسمح بإضافة 10 عملاء، وتشمل المزايا الأساسية. المزايا المتقدمة مثل المساعد الذكي وربط واتساب تحتاج تجربة سارية أو اشتراكًا مدفوعًا.</p>}
      {active && left <= 5 && <p className="rounded-xl bg-amber-500/10 p-3 text-sm text-amber-700">اشتراكك على وشك الانتهاء. يمكنك التجديد الآن دون فقدان الأيام المتبقية.</p>}
      {expired && <div className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive"><p>اشتراكك منتهي. بياناتك متاحة للعرض فقط، وجميع المزايا المدفوعة متوقفة.</p><p className="mt-1 font-semibold">{graceDaysLeft > 0 ? `بياناتك محفوظة بالكامل، ومتَبقّي ${graceDaysLeft} يوم على انتهاء مهلة التجديد.` : "انتهت مهلة الاحتفاظ؛ سيتم الرجوع للخطة المجانية والاحتفاظ بأقدم 10 عملاء فقط."}</p></div>}
    </Card>}

    {!requestPage && !!scheduledChange.data && <Card className="space-y-3 border-sky-500/40 bg-sky-500/5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold">تغيير باقة مجدول</h2>
        <Pill tone={scheduledChange.data.status === "approved" ? "success" : "warning"}>{scheduledChange.data.status === "approved" ? "مدفوع ومعتمد" : "مدفوع وقيد المراجعة"}</Pill>
      </div>
      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
        <div className="rounded-lg bg-background/70 p-2"><span className="block text-xs text-muted-foreground">الباقة الجديدة</span><strong>{scheduledPlan.data?.name ?? "باقة جديدة"}</strong></div>
        <div className="rounded-lg bg-background/70 p-2"><span className="block text-xs text-muted-foreground">نوع الاشتراك</span><strong>{scheduledChange.data.target_term === "annual" ? "سنوي" : "شهري"}</strong></div>
        <div className="rounded-lg bg-background/70 p-2"><span className="block text-xs text-muted-foreground">الباقة الجديدة تبدأ في</span><strong>{date(scheduledChange.data.effective_at)}</strong></div>
      </div>
      <p className="text-sm leading-7">
        {scheduledChange.data.status === "approved"
          ? `دفعت ${money(Number(scheduledChange.data.amount ?? 0))}، والتغيير معتمد. الباقة الحالية شغالة لحد ${date(current?.ends_at)}، والباقة الجديدة تبدأ في ${date(scheduledChange.data.effective_at)}.`
          : `دفعت ${money(Number(scheduledChange.data.amount ?? 0))}، وطلبك مستني موافقة الإدارة. الباقة الجديدة مش هتبدأ غير بعد الموافقة، وفي ${date(scheduledChange.data.effective_at)}.`}
      </p>
      <p className="text-xs text-muted-foreground">لو الطلب ما اتعتمدش قبل التاريخ ده، التغيير مش هيتطبق تلقائيًا.</p>
      <Button type="button" variant="outline" className="w-full" disabled={cancelScheduledChange.isPending} onClick={() => { if (window.confirm("هل تريد إلغاء طلب تغيير الباقة؟ هيتلغى الطلب ومش هيتطبق أي تغيير.")) cancelScheduledChange.mutate(); }}>إلغاء طلب التغيير</Button>
    </Card>}
    {step === 1 && <Card className="space-y-4 p-4 sm:p-5">
      
      <div><h2 className="font-bold">ماذا تريد أن تفعل؟</h2><p className="mt-1 text-sm text-muted-foreground">اختر الخطوة المناسبة، وستظهر لك التفاصيل المطلوبة فقط.</p></div>
      {!active && <Button className="w-full" disabled={pending || (expired && !graceRenewal)} onClick={() => openRequestPage(expired ? "renew" : "subscribe")}>{expired ? (graceRenewal ? "جدد خلال مهلة الاحتفاظ" : "انتهت مهلة التجديد") : "اشترك في الخطة المدفوعة"}</Button>}
      {active && <div className="grid gap-2 sm:grid-cols-2"><Button className="w-full" disabled={pending} onClick={() => openRequestPage("upgrade")}>زيادة عدد العملاء</Button><Button className="w-full" variant="outline" disabled={pending} onClick={() => setActionChoice(true)}>تغيير الباقة أو التجديد المبكر</Button></div>}
      {pending && <p className="text-center text-xs text-amber-700">لديك طلب اشتراك قيد المراجعة بالفعل. انتظر قرار الإدارة قبل إرسال طلب آخر.</p>}
      {!methods.data.length && <p className="text-center text-xs text-muted-foreground">طريقة الدفع غير متاحة حاليًا. تواصل مع إدارة المنصة.</p>}
    </Card>}
    {step === 2 && <Card className="space-y-4 p-4 sm:p-5">
      <div className="flex justify-start"><Button type="button" variant="outline" onClick={() => requestPage ? navigate({ to: "/subscription" }) : setStep(1)}>رجوع</Button></div>
      {requestMode === "early_renew" ? <>
        <div><h2 className="font-bold">التجديد المبكر</h2><p className="mt-1 text-sm text-muted-foreground">جدد اشتراكك بنفس السعة الحالية، ويبدأ الشهر الجديد بعد انتهاء اشتراكك الحالي.</p></div>
        <div className="rounded-xl border p-3"><div className="flex items-center justify-between text-sm"><span>سعر التجديد المطلوب</span><strong className="text-xl text-primary">{money(amount)}</strong></div><p className="mt-1 text-xs text-muted-foreground">{limit} عميل × {money(unitPrice)} شهريًا{effectiveDiscount ? ` بعد خصم ${effectiveDiscount}%` : ""} · شهر إضافي يبدأ بعد انتهاء اشتراكك الحالي.</p></div>
        <section className="space-y-3 rounded-xl border border-sky-500/30 bg-sky-500/10 p-4">
          <h3 className="font-extrabold text-sky-800 dark:text-sky-200">طريقة التحويل</h3>
          {selectedMethod ? <div className="space-y-2 rounded-lg bg-background/80 p-3">
            <div className="flex items-center justify-between gap-3"><div className="min-w-0"><p className="font-bold">{selectedMethod.name}</p><p className="mt-1 break-all text-lg font-extrabold" dir="ltr">{selectedMethod.account_number || "بيانات التحويل غير متاحة"}</p></div>
              <Button type="button" size="sm" variant="outline" disabled={!selectedMethod.account_number} onClick={() => { void navigator.clipboard.writeText(selectedMethod.account_number); toast.success("تم نسخ رقم التحويل"); }}>نسخ</Button>
            </div>
            {selectedMethod.instructions && <p className="whitespace-pre-wrap border-t pt-2 text-sm text-muted-foreground">{selectedMethod.instructions}</p>}
          </div> : <p className="rounded-lg bg-background/80 p-3 text-sm text-muted-foreground">طريقة الدفع غير متاحة حاليًا. تواصل مع إدارة المنصة.</p>}
        </section>
        <section className="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
          <h3 className="font-extrabold text-emerald-800 dark:text-emerald-200">إثبات الدفع</h3>
          <div className="space-y-2"><Label htmlFor="transfer-from">{bankTransfer ? "رقم الحساب البنكي الذي تم التحويل منه" : "رقم الهاتف الذي تم التحويل منه"}</Label><Input id="transfer-from" inputMode={bankTransfer ? "text" : "tel"} dir="ltr" value={transferFrom} onChange={e=>setTransferFrom(e.target.value)} placeholder={bankTransfer ? "اكتب رقم الحساب البنكي" : "01xxxxxxxxx"} /></div>
          <div className="space-y-3"><Label htmlFor="proof">اختار صورة إثبات التحويل من المعرض</Label>
            <input id="proof" type="file" accept="image/*" disabled={proofUploading || request.isPending} onChange={e => { const input=e.currentTarget; const file=input.files?.item(0) ?? null; input.value=""; handleProofSelection(file); }} className="flex h-11 w-full rounded-xl border border-input bg-card px-3 py-1 text-base shadow-sm file:me-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1 file:text-sm file:font-medium file:text-foreground md:text-sm" />
            {proofUploadError && <p role="alert" className="text-xs text-destructive">{proofUploadError}</p>}
            {proofFile && <div className="space-y-2 rounded-lg border bg-background p-3">{proofPreviewUrl && /^image\//.test(proofFile.type) && <img src={proofPreviewUrl} alt="معاينة إثبات التحويل" className="mx-auto max-h-56 max-w-full rounded-lg object-contain" />}<p className="break-all text-center text-sm font-semibold">{proofFile.name}</p><p className="text-center text-xs text-muted-foreground">تم اختيار الملف. هيتم رفعه عند إرسال الطلب.</p><Button type="button" size="sm" variant="outline" disabled={proofUploading || request.isPending} onClick={removeSelectedProof}>إزالة الملف المختار</Button></div>}
          </div>
          <Button className="w-full" disabled={request.isPending || proofUploading || !draftReady || !!pending || methods.data.length===0 || !methodId || !proofFile || !transferFrom.trim()} onClick={()=>request.mutate()}>{proofUploading ? "جارٍ رفع الصورة وإرسال الطلب..." : "إرسال طلب التجديد"}</Button>
        </section>
        {pending&&<p className="text-center text-xs text-amber-700">لديك طلب اشتراك قيد المراجعة بالفعل. انتظر قرار الإدارة قبل إرسال طلب آخر.</p>}
      </> : <>
        <div><p className="text-xs text-muted-foreground">الخطوة ٢ من ٣</p><h2 className="font-bold">{active ? "تحديد تفاصيل الزيادة" : graceRenewal ? "استعادة اشتراكك السابق" : "تفاصيل الخطة المدفوعة"}</h2></div>
        <section className="space-y-3">
          <h3 className="text-base font-extrabold">مزايا الخطة المدفوعة</h3>
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-center"><p className="text-lg font-extrabold text-emerald-700 dark:text-emerald-300">العميل الواحد بـ{money(unitPrice)} شهريًا{effectiveDiscount ? ` بعد خصم ${effectiveDiscount}%` : ""}</p><p className="mt-1 text-xs text-muted-foreground">ادفع على قد عدد العملاء اللي تختاره، بدون باقات إجبارية كبيرة.</p></div>
          <ul className="grid gap-2 rounded-xl bg-muted/50 p-3 text-sm sm:grid-cols-2"><li>✓ مساعد ذكاء اصطناعي</li><li>✓ ربط واتساب</li><li>✓ دعم فني</li><li>✓ تحديد عدد العملاء حسب اختيارك</li><li>✓ تعدد الحسابات</li><li>✓ إصدار الفواتير تلقائيًا يوم 12 ويوم 28</li></ul>
        </section>
        <div className="space-y-2"><Label htmlFor="customer-capacity">{isCapacityIncrease ? "اكتب عدد العملاء الإضافيين" : "حدد عدد العملاء المطلوبين"}</Label>
          <Input id="customer-capacity" type="number" min={isCapacityIncrease ? 1 : minimumCapacity} step={1} disabled={renewalCapacityLocked} value={capacityInputValue} placeholder={isCapacityIncrease ? "اكتب العدد الإضافي (1 أو 10 أو أي عدد)" : `اكتب عدد العملاء (الحد الأدنى ${minimumCapacity})`} onChange={e=>setCapacity(e.target.value)} />
          {!capacityValid && capacityInputValue.trim() === "" && <p className="text-xs text-muted-foreground">{isCapacityIncrease ? "اكتب عدد العملاء الإضافيين، والحد الأدنى عميل واحد." : "اكتب عدد العملاء المطلوب. الحد الأدنى 10 عملاء."}</p>}
          {!capacityValid && capacityInputValue.trim() !== "" && <p className="text-xs text-destructive">{isCapacityIncrease ? "اكتب عددًا صحيحًا يبدأ من 1 عميل إضافي." : `لا يمكن اختيار أقل من ${minimumCapacity} عميلًا، ويجب إدخال عدد صحيح.`}</p>}
        </div>
        {active && <p className="text-xs text-muted-foreground">حدك الحالي {limit} عميل. اكتب عدد العملاء الإضافيين فقط؛ مثال: 1 أو 10. السعة الجديدة ستكون {chosen} عميل.</p>}
        {graceRenewal && <p className="text-xs text-muted-foreground">سيتم استعادة سعتك المدفوعة السابقة ({limit} عميل) كما كانت، مع الاحتفاظ بكل بياناتك خلال مهلة التجديد.</p>}
        {!active && !graceRenewal && (customers.data ?? 0) > 10 && <p className="text-xs text-muted-foreground">لديك {customers.data} عميلًا غير مؤرشف. عند الاشتراك الجديد يجب ألا تقل السعة عن عدد عملائك الحاليين.</p>}
        <div className="rounded-xl border p-3"><div className="flex items-center justify-between text-sm"><span>المبلغ المطلوب تحويله</span><strong className="text-xl text-primary">{capacityValid ? money(amount) : "—"}</strong></div><p className="mt-1 text-xs text-muted-foreground">{!capacityValid ? "أدخل عدد العملاء أولًا ليظهر مبلغ التحويل المطلوب." : kind === "upgrade" ? "قيمة زيادة العملاء الإضافيين حتى موعد انتهاء اشتراكك الحالي." : `قيمة اشتراك شهر واحد بسعر ${money(unitPrice)} لكل عميل${effectiveDiscount ? ` بعد خصم ${effectiveDiscount}%` : ""}.`}</p></div>
        <Button className="w-full" disabled={!capacityValid || !!pending || methods.data.length===0 || (kind === "renew" && !graceRenewal)} onClick={() => setStep(3)}>متابعة للدفع</Button>
      </>}
    </Card>}
    {step === 3 && <Card className="space-y-4 p-4 sm:p-5">
      <div className="flex justify-start"><Button type="button" variant="outline" onClick={() => setStep(2)}>رجوع</Button></div>
      <div><p className="text-xs text-muted-foreground">الخطوة ٣ من ٣</p><h2 className="font-bold">استكمال طلب الاشتراك</h2><p className="mt-1 text-xs text-muted-foreground">المبلغ المطلوب تحويله: {money(amount)} · {chosen} عميل · {money(unitPrice)} لكل عميل شهريًا{effectiveDiscount ? ` بعد خصم ${effectiveDiscount}%` : ""}</p></div>
      <section className="space-y-3 rounded-xl border border-sky-500/30 bg-sky-500/10 p-4"><h3 className="font-extrabold text-sky-800 dark:text-sky-200">طريقة الدفع</h3>
        {selectedMethod ? <div className="space-y-2 rounded-lg bg-background/80 p-3"><div className="flex items-center justify-between gap-3"><div className="min-w-0"><p className="font-bold">{selectedMethod.name}</p><p className="mt-1 break-all text-lg font-extrabold" dir="ltr">{selectedMethod.account_number || "بيانات التحويل غير متاحة"}</p></div><Button type="button" size="sm" variant="outline" disabled={!selectedMethod.account_number} onClick={() => { void navigator.clipboard.writeText(selectedMethod.account_number); toast.success("تم نسخ رقم التحويل"); }}>نسخ</Button></div>{selectedMethod.instructions && <p className="whitespace-pre-wrap border-t pt-2 text-sm text-muted-foreground">{selectedMethod.instructions}</p>}</div> : <p className="rounded-lg bg-background/80 p-3 text-sm text-muted-foreground">طريقة الدفع غير متاحة حاليًا. تواصل مع إدارة المنصة.</p>}
      </section>
      <section className="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4"><h3 className="font-extrabold text-emerald-800 dark:text-emerald-200">إثبات التحويل</h3>
        <div className="space-y-2"><Label htmlFor="transfer-from">{bankTransfer ? "رقم الحساب البنكي الذي تم التحويل منه" : "رقم الهاتف الذي تم التحويل منه"}</Label><Input id="transfer-from" inputMode={bankTransfer ? "text" : "tel"} dir="ltr" value={transferFrom} onChange={e=>setTransferFrom(e.target.value)} placeholder={bankTransfer ? "اكتب رقم الحساب البنكي" : "01xxxxxxxxx"} /></div>
        <div className="space-y-3"><Label htmlFor="proof">اختار صورة إثبات التحويل من المعرض</Label><input id="proof" type="file" accept="image/*" disabled={proofUploading || request.isPending} onChange={e => { const input=e.currentTarget; const file=input.files?.item(0) ?? null; input.value=""; handleProofSelection(file); }} className="flex h-11 w-full rounded-xl border border-input bg-card px-3 py-1 text-base shadow-sm file:me-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1 file:text-sm file:font-medium file:text-foreground md:text-sm" />
          {proofUploadError && <p role="alert" className="text-xs text-destructive">{proofUploadError}</p>}
          {proofFile && <div className="space-y-2 rounded-lg border bg-background p-3">{proofPreviewUrl && /^image\//.test(proofFile.type) && <img src={proofPreviewUrl} alt="معاينة إثبات التحويل" className="mx-auto max-h-56 max-w-full rounded-lg object-contain" />}<p className="break-all text-center text-sm font-semibold">{proofFile.name}</p><p className="text-center text-xs text-muted-foreground">تم اختيار الملف. هيتم رفعه عند إرسال الطلب.</p><Button type="button" size="sm" variant="outline" disabled={proofUploading || request.isPending} onClick={removeSelectedProof}>إزالة الملف المختار</Button></div>}
        </div>
        <div className="space-y-2"><Label htmlFor="payment-notes">ملاحظات إضافية (اختياري)</Label><Textarea id="payment-notes" value={notes} onChange={e=>setNotes(e.target.value)} rows={2} /></div>
        <Button className="w-full" disabled={request.isPending || proofUploading || !draftReady || !!pending || methods.data.length===0 || !methodId || !proofFile} onClick={()=>request.mutate()}>{request.isPending?<RefreshCw className="ms-2 size-4 animate-spin"/>:proofUploading?<RefreshCw className="ms-2 size-4 animate-spin"/>:<Upload className="ms-2 size-4"/>} {proofUploading ? "جارٍ رفع الصورة وإرسال الطلب..." : "إرسال طلب الاشتراك"}</Button>
      </section>
      {pending&&<p className="text-center text-xs text-amber-700">لديك طلب اشتراك قيد المراجعة بالفعل. انتظر قرار الإدارة قبل إرسال طلب آخر.</p>}
    </Card>}
    {!requestPage && step === 1 && <Card className="space-y-3 p-4 sm:p-5"><h2 className="font-bold">طلبات الاشتراك السابقة</h2>{!requests.data?.length?<p className="text-sm text-muted-foreground">لا توجد طلبات سابقة.</p>:requests.data.slice(0, 2).map((r:any)=><div key={r.id} className="flex items-center justify-between gap-3 border-b pb-3 last:border-0"><div className="min-w-0"><p className="text-sm font-semibold">{r.request_type==="upgrade"?"زيادة عدد العملاء":r.request_type==="early_renew"?"تجديد مبكر":r.request_type==="renew"?"تجديد اشتراك":"اشتراك جديد"} · {r.requested_customer_limit} عميل</p><p className="text-xs text-muted-foreground">{date(r.created_at)} · {money(Number(r.amount))}</p>{r.admin_note&&<p className="mt-1 text-xs text-muted-foreground">{r.admin_note}</p>}</div><Pill tone={r.status==="approved"?"success":r.status==="rejected"?"destructive":"warning"}>{r.status==="approved"?"مقبول":r.status==="rejected"?"مرفوض":"قيد المراجعة"}</Pill></div> )}</Card>}
  </div>;
}
