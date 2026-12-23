import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowRight, CheckCircle2, Copy, FileImage, FileText, Gift, Loader2, RefreshCw, UploadCloud, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { resolveCurrentTenantId } from "@/lib/tenant-context";
import { notifyOwnerOfSubscriptionRequest } from "@/lib/push.functions";
import { digitsOnly } from "@/lib/numeric-input";
import { Card, ErrorBox, Loading, Pill } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const db = supabase as any;
const DRAFT_PREFIX = "net-lite-payment-v2:";
const money = (n: number) => new Intl.NumberFormat("ar-EG-u-nu-latn", { maximumFractionDigits: 2 }).format(n) + " جنيه";
const fmtDate = (iso: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "long", year: "numeric" }).format(new Date(iso));
const PROOF_DRAFT_DB = "net-lite-subscription-proof-drafts";
const PROOF_DRAFT_STORE = "proofs";
function openProofDraftDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") { reject(new Error("تخزين الملفات غير متاح")); return; }
    const request = indexedDB.open(PROOF_DRAFT_DB, 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(PROOF_DRAFT_STORE)) request.result.createObjectStore(PROOF_DRAFT_STORE, { keyPath: "key" }); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("تعذر فتح التخزين المحلي"));
  });
}
async function saveProofDraft(key: string, file: File): Promise<void> {
  const database = await openProofDraftDb();
  try { await new Promise<void>((resolve, reject) => { const tx = database.transaction(PROOF_DRAFT_STORE, "readwrite"); tx.objectStore(PROOF_DRAFT_STORE).put({ key, file }); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); }); }
  finally { database.close(); }
}
async function readProofDraft(key: string): Promise<File | null> {
  const database = await openProofDraftDb();
  try { return await new Promise<File | null>((resolve, reject) => { const tx = database.transaction(PROOF_DRAFT_STORE, "readonly"); const request = tx.objectStore(PROOF_DRAFT_STORE).get(key); request.onsuccess = () => { const file = request.result?.file; resolve(file instanceof Blob ? new File([file], file instanceof File ? file.name : "payment-proof", { type: file.type }) : null); }; request.onerror = () => reject(request.error); }); }
  finally { database.close(); }
}
async function removeProofDraft(key: string): Promise<void> {
  const database = await openProofDraftDb();
  try { await new Promise<void>((resolve, reject) => { const tx = database.transaction(PROOF_DRAFT_STORE, "readwrite"); tx.objectStore(PROOF_DRAFT_STORE).delete(key); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); }); }
  finally { database.close(); }
}
const allowedTypes: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
};

export function SubscriptionPaymentRequest() {
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const mode = (location.search as Record<string, string | undefined>).mode ?? "";
  const isChange = mode === "change";
  const [capacity, setCapacity] = useState("");
  const [planId, setPlanId] = useState("");
  const [term, setTerm] = useState<"monthly" | "annual">("monthly");
  const [transferFrom, setTransferFrom] = useState("");
  const [notes, setNotes] = useState("");
  const [proofPath, setProofPath] = useState("");
  const [proofName, setProofName] = useState("");
  const [proofUrl, setProofUrl] = useState("");
  const [proofBusy, setProofBusy] = useState(false);
  const [proofError, setProofError] = useState("");
  const [draftReady, setDraftReady] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3>(1);

  const tenant = useQuery({
    queryKey: ["payment-v2-tenant"],
    queryFn: async () => {
      const data = await resolveCurrentTenantId();
      if (!data) throw new Error("تعذر تحديد حساب التاجر الحالي");
      return data;
    },
    staleTime: 5 * 60_000,
  });
  const tenantId = tenant.data;
  const draftKey = tenantId ? DRAFT_PREFIX + tenantId : null;

  const testTenant = useQuery({
    queryKey: ["payment-v2-test-tenant", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("is_platform_test_tenant");
      if (error) throw error;
      return data === true;
    },
  });
  const billingSettings = useQuery({
    queryKey: ["payment-v2-billing-settings"],
    enabled: !!tenantId,
    queryFn: async () => {
      const { data, error } = await db.from("platform_billing_settings")
        .select("price_per_customer,discount_percent,discount_audience,discount_started_at,free_mode")
        .eq("id", true).single();
      if (error) throw error;
      return data;
    },
    staleTime: 15_000,
  });
  const plans = useQuery({
    queryKey: ["payment-v2-plans"],
    enabled: !!tenantId,
    queryFn: async () => {
      const { data, error } = await db.from("platform_plans")
        .select("id,code,name,customer_limit,monthly_price,annual_paid_months,annual_bonus_months,sort_order")
        .eq("is_active", true).order("sort_order");
      if (error) throw error;
      return (data ?? []) as any[];
    },
    staleTime: 5 * 60_000,
  });
  const merchantCreatedAt = useQuery({
    queryKey: ["payment-v2-merchant-created-at", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      const { data, error } = await db.from("tenants").select("created_at").eq("id", tenantId).single();
      if (error) throw error;
      return data?.created_at as string | null;
    },
    staleTime: 5 * 60_000,
  });
  const subscription = useQuery({
    queryKey: ["payment-v2-subscription", tenantId],
    enabled: !!tenantId && testTenant.data !== true,
    queryFn: async () => {
      const { data, error } = await db.from("platform_subscriptions").select("*").eq("tenant_id", tenantId).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const methods = useQuery({
    queryKey: ["payment-v2-methods"],
    enabled: testTenant.data === false,
    queryFn: async () => {
      const { data, error } = await db.from("platform_payment_methods").select("*").eq("is_active", true).order("sort_order").limit(1);
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 30_000,
  });
  const customers = useQuery({
    queryKey: ["payment-v2-customers", tenantId],
    enabled: !!tenantId && testTenant.data !== true,
    queryFn: async () => {
      const { count, error } = await supabase.from("customers").select("id", { count: "exact", head: true }).neq("status", "archived");
      if (error) throw error;
      return count ?? 0;
    },
  });
  const pending = useQuery({
    queryKey: ["payment-v2-pending", tenantId],
    enabled: !!tenantId && testTenant.data !== true,
    queryFn: async () => {
      const { count, error } = await db.from("platform_subscription_requests").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("status", "pending");
      if (error) throw error;
      return (count ?? 0) > 0;
    },
  });

  useEffect(() => {
    if (!draftKey) return;
    let cancelled = false;
    const restoreDraft = async () => {
      let existingPath = "";
      try {
        const raw = sessionStorage.getItem(draftKey);
        if (raw) {
          const draft = JSON.parse(raw) as { capacity?: string; transferFrom?: string; notes?: string; proofPath?: string; proofName?: string };
          if (typeof draft.capacity === "string") setCapacity(draft.capacity);
          if (typeof draft.transferFrom === "string") setTransferFrom(draft.transferFrom);
          if (typeof draft.notes === "string") setNotes(draft.notes);
          if (typeof draft.proofPath === "string") { setProofPath(draft.proofPath); existingPath = draft.proofPath; }
          if (typeof draft.proofName === "string") setProofName(draft.proofName);
        }
        const legacyKey = "net-lite-subscription-request:" + tenantId;
        if (!existingPath) { const savedFile = await readProofDraft(legacyKey); if (!cancelled && savedFile) void selectProof(savedFile); }
        else await removeProofDraft(legacyKey).catch(() => undefined);
      } catch (error) { console.warn("Could not restore payment draft", error); }
      finally { if (!cancelled) setDraftReady(true); }
    };
    void restoreDraft();
    return () => { cancelled = true; };
  }, [draftKey]);

  useEffect(() => {
    if (!draftKey || !draftReady) return;
    try { sessionStorage.setItem(draftKey, JSON.stringify({ capacity, transferFrom, notes, proofPath, proofName })); }
    catch (error) { console.warn("Could not persist payment draft", error); }
  }, [draftKey, draftReady, capacity, transferFrom, notes, proofPath, proofName]);

  useEffect(() => {
    let cancelled = false;
    if (!proofPath) { setProofUrl(""); return; }
    void supabase.storage.from("platform-subscription-proofs").createSignedUrl(proofPath, 300).then(({ data, error }) => {
      if (!cancelled) setProofUrl(!error && data?.signedUrl ? data.signedUrl : "");
    });
    return () => { cancelled = true; };
  }, [proofPath]);

  const current = subscription.data;
  const active = current?.status === "active" && current.ends_at && new Date(current.ends_at).getTime() > Date.now();
  const expired = current?.status === "expired" || (current?.status === "active" && !!current?.ends_at && new Date(current.ends_at).getTime() <= Date.now());
  const graceRenewal = expired && !!current?.ends_at && Date.now() < new Date(current.ends_at).getTime() + 30 * 86400000;
  const currentLimit = Number(current?.customer_limit ?? 10);
  const customerCount = customers.data ?? 0;
  const planList: any[] = plans.data ?? [];
  const currentPlan = planList.find((plan) => plan.id === current?.plan_id) ?? null;
  const selectedPlan = planList.find((plan) => plan.id === planId) ?? null;
  const lockedRenewal = (active && mode === "early_renew") || (graceRenewal && mode === "renew");
  const requestType = mode === "subscribe" ? "subscribe" : mode === "early_renew" ? "early_renew" : mode === "renew" ? "renew" : active ? "upgrade" : expired ? "renew" : "subscribe";
  const topUp = active && requestType === "upgrade";
  // A top-up and a renewal both inherit the term of the subscription they act on;
  // only a fresh subscription lets the merchant pick.
  const effectiveTerm: "monthly" | "annual" = (topUp || lockedRenewal) ? (current?.term === "annual" ? "annual" : "monthly") : term;
  const planRate = (plan: any) => Number(plan?.customer_limit) > 0 ? Number(plan.monthly_price) / Number(plan.customer_limit) : 0;
  const planMonthlyAmount = (plan: any, seats: number) =>
    Math.round((Number(plan.monthly_price) + Math.max(0, seats - Number(plan.customer_limit)) * planRate(plan)) * 100) / 100;
  const extraParsed = capacity.trim() === "" ? null : Number(capacity);
  const extraValid = extraParsed !== null && Number.isInteger(extraParsed) && extraParsed >= 1;
  // A merchant is never pushed below the customers he already has: the plan's
  // capacity is the floor, and anything above it is billed at the plan's rate.
  const chosen = topUp
    ? currentLimit + (extraValid ? Number(extraParsed) : 0)
    : lockedRenewal
      ? currentLimit
      : selectedPlan ? Math.max(Number(selectedPlan.customer_limit), customerCount) : currentLimit;
  const pricingPlan = topUp || lockedRenewal ? currentPlan : selectedPlan;
  const capacityValid = topUp ? extraValid : lockedRenewal || !!selectedPlan || !!currentPlan;
  const totalDays = active && current?.starts_at && current?.ends_at ? Math.max(1, (new Date(current.ends_at).getTime() - new Date(current.starts_at).getTime()) / 86400000) : 30;
  const daysLeft = active && current?.ends_at ? Math.max(0, (new Date(current.ends_at).getTime() - Date.now()) / 86400000) : 0;
  // Subscriptions created before the plans keep their per-customer price.
  const legacyUnitPrice = Number(billingSettings.data?.price_per_customer ?? 1);
  const configuredDiscount = Number(billingSettings.data?.discount_percent ?? 0);
  const audience = billingSettings.data?.discount_audience ?? "none";
  const merchantIsNew = !!merchantCreatedAt.data && !!billingSettings.data?.discount_started_at &&
    new Date(merchantCreatedAt.data).getTime() >= new Date(billingSettings.data.discount_started_at).getTime();
  const discountApplies = configuredDiscount > 0 && (
    audience === "all" || (audience === "new" && merchantIsNew) || (audience === "existing" && !merchantIsNew)
  );
  const effectiveDiscount = discountApplies ? configuredDiscount : 0;
  const discountFactor = 1 - effectiveDiscount / 100;
  const currentTermPaidMonths = current?.term === "annual" ? Number(currentPlan?.annual_paid_months ?? 12) : 1;
  const baseAmount = (() => {
    if (topUp) {
      const extra = extraValid ? Number(extraParsed) : 0;
      const rate = currentPlan ? planRate(currentPlan) : legacyUnitPrice;
      const months = currentPlan ? currentTermPaidMonths : 1;
      return Math.round(extra * rate * months * daysLeft / totalDays * 100) / 100;
    }
    if (pricingPlan) {
      const months = effectiveTerm === "annual" ? Number(pricingPlan.annual_paid_months ?? 12) : 1;
      return Math.round(planMonthlyAmount(pricingPlan, chosen) * months * 100) / 100;
    }
    return Math.round(chosen * legacyUnitPrice * (effectiveTerm === "annual" ? 12 : 1) * 100) / 100;
  })();
  const amount = useMemo(
    () => Math.round(baseAmount * discountFactor * 100) / 100,
    [baseAmount, discountFactor],
  );
  const method = methods.data?.[0] ?? null;
  const bank = method?.method_type === "bank";

  function persistDraft(next: Partial<{ proofPath: string; proofName: string }>) {
    if (!draftKey) return;
    try { sessionStorage.setItem(draftKey, JSON.stringify({ capacity, transferFrom, notes, proofPath, proofName, ...next })); }
    catch (error) { console.warn("Could not persist payment draft", error); }
  }

  async function selectProof(file: File | null) {
    if (!file) return;
    setProofError("");
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    const mime = allowedTypes[file.type] ? file.type : (ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "");
    if (!mime || !allowedTypes[mime]) { setProofError("الملف غير مدعوم. اختار صورة JPG أو PNG أو WEBP."); return; }
    if (file.size > 5 * 1024 * 1024) { setProofError("حجم الملف لازم يكون 5 ميجابايت أو أقل."); return; }
    if (!tenantId) { setProofError("لسه بنحدد حسابك. حاول تاني بعد لحظات."); return; }

    setProofBusy(true);
    try {
      const legacyKey = "net-lite-subscription-request:" + tenantId;
      try {
        await saveProofDraft(legacyKey, file);
      } catch (backupError) {
        console.warn("Could not save local payment proof backup; continuing with direct upload", backupError);
      }
      const path = tenantId + "/" + crypto.randomUUID() + "." + allowedTypes[mime];
      const { error } = await supabase.storage.from("platform-subscription-proofs").upload(path, file, { upsert: false, contentType: mime });
      if (error) throw new Error("فشل رفع الإثبات: " + error.message);
      const previous = proofPath;
      setProofPath(path);
      setProofName(file.name);
      persistDraft({ proofPath: path, proofName: file.name });
      await removeProofDraft("net-lite-subscription-request:" + tenantId).catch((error) => console.warn("Could not clear local proof backup", error));
      if (previous && previous !== path) {
        const removed = await supabase.storage.from("platform-subscription-proofs").remove([previous]);
        if (removed.error) console.warn("Could not remove replaced payment proof", removed.error);
      }
      toast.success("تم رفع الإثبات وحفظه. تقدر تكمل طلبك بأمان.");
    } catch (error) {
      setProofError(error instanceof Error ? error.message : "تعذر رفع إثبات التحويل");
    } finally { setProofBusy(false); }
  }

  async function removeProof() {
    if (!proofPath) return;
    setProofBusy(true);
    try {
      const { error } = await supabase.storage.from("platform-subscription-proofs").remove([proofPath]);
      if (error) throw error;
      setProofPath("");
      setProofName("");
      setProofUrl("");
      await removeProofDraft("net-lite-subscription-request:" + tenantId).catch(() => undefined);
      persistDraft({ proofPath: "", proofName: "" });
      toast.success("تمت إزالة الإثبات");
    } catch (error) { toast.error(error instanceof Error ? error.message : "تعذر إزالة الإثبات"); }
    finally { setProofBusy(false); }
  }

  const submit = useMutation({
    mutationFn: async () => {
      if (!tenantId || !method?.id) throw new Error("طريقة الدفع غير متاحة حاليًا.");
      if (requestType === "renew" && !graceRenewal) throw new Error("انتهت مهلة التجديد البالغة 30 يومًا. انتظر الرجوع للخطة المجانية ثم قدم طلب اشتراك جديد.");
      if (!capacityValid) throw new Error("راجع عدد العملاء المطلوب.");
      if (isChange && !selectedPlan) throw new Error("اختار الباقة اللي عايز تنتقل لها.");
      if (pending.data) throw new Error("لديك طلب قيد المراجعة بالفعل.");
      if (!proofPath) throw new Error("ارفع إثبات التحويل الأول وانتظر اكتمال رفعه.");
      if (!transferFrom.trim()) throw new Error(bank ? "اكتب رقم الحساب الذي تم التحويل منه." : "اكتب رقم الهاتف الذي تم التحويل منه.");
      const user = await supabase.auth.getUser();
      if (!user.data.user) throw new Error("انتهت الجلسة. سجّل الدخول مرة أخرى.");
      const { data: proofCheck, error: proofError } = await supabase.storage.from("platform-subscription-proofs").createSignedUrl(proofPath, 60);
      if (proofError || !proofCheck?.signedUrl) throw new Error("تعذر التحقق من ملف الإثبات المرفوع. ارفعه مرة أخرى.");
      if (isChange) {
        const { data: changed, error: changeError } = await db.from("platform_subscription_changes").insert({
          tenant_id: tenantId,
          requested_by: user.data.user.id,
          target_plan_id: selectedPlan!.id,
          target_term: effectiveTerm,
          effective_at: current?.ends_at ?? new Date().toISOString(),
          payment_method_id: method.id,
          transfer_from: transferFrom.trim(),
          proof_path: proofPath,
          amount,
          status: "pending",
        }).select("id").single();
        if (changeError) {
          if (changeError.code === "23505") throw new Error("عندك طلب تغيير باقة مفتوح بالفعل. استنى قرار الإدارة.");
          throw changeError;
        }
        try { await notifyOwnerOfSubscriptionRequest({ data: { requestId: changed.id } }); }
        catch (notificationError) { console.warn("Could not notify the owner about the scheduled change", notificationError); }
        return changed;
      }
      const { data, error } = await db.from("platform_subscription_requests").insert({
        tenant_id: tenantId,
        requested_by: user.data.user.id,
        request_type: requestType,
        requested_customer_limit: chosen,
        plan_id: pricingPlan?.id ?? null,
        term: effectiveTerm,
        payment_method_id: method.id,
        transfer_from: transferFrom.trim(),
        is_bank_transfer: bank,
        proof_path: proofPath,
        merchant_note: notes.trim(),
      }).select("id").single();
      if (error) {
        if (error.code === "23505") {
          const cleanup = await supabase.storage.from("platform-subscription-proofs").remove([proofPath]);
          if (cleanup.error) console.warn("Could not remove duplicate request proof", cleanup.error);
          await removeProofDraft("net-lite-subscription-request:" + tenantId).catch((cleanupError) => console.warn("Could not clear duplicate request draft", cleanupError));
          throw new Error("لديك بالفعل طلب اشتراك أو تجديد قيد المراجعة. انتظر قرار الإدارة قبل إرسال طلب جديد.");
        }
        throw error;
      }
      try { await notifyOwnerOfSubscriptionRequest({ data: { requestId: data.id } }); }
      catch (notificationError) { console.warn("Could not notify platform owner about subscription request", notificationError); }
      return data;
    },
    onSuccess: () => {
      toast.success(isChange ? "وصل طلب تغيير الباقة وإثبات التحويل. الباقة الجديدة هتبدأ أول ما الفترة الحالية تخلص." : "وصل طلبك وإثبات التحويل بنجاح. هتقدر تتابع المراجعة من صفحة الاشتراك.");
      if (draftKey) sessionStorage.removeItem(draftKey);
      setProofPath(""); setProofName(""); setProofUrl("");
      void qc.invalidateQueries({ queryKey: ["merchant-subscription-requests", tenantId] });
      void qc.invalidateQueries({ queryKey: ["merchant-pending-subscription-request", tenantId] });
      void qc.invalidateQueries({ queryKey: ["payment-v2-pending", tenantId] });
      void qc.invalidateQueries({ queryKey: ["platform-subscription-requests-redesign"] });
      navigate({ to: "/subscription" });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر إرسال الطلب. بياناتك المحفوظة لم يتم مسحها."),
  });

  if (testTenant.data === true) return <div dir="rtl" className="space-y-4"><Card className="p-5"><h1 className="font-bold">حساب الاختبار</h1><p className="mt-2 text-sm text-muted-foreground">حساب الاختبار لا يحتاج إلى طلب دفع أو رفع إثبات تحويل.</p><Button className="mt-4" onClick={() => navigate({ to: "/subscription" })}>العودة للاشتراك</Button></Card></div>;
  if (tenant.isLoading || testTenant.isLoading || billingSettings.isLoading || merchantCreatedAt.isLoading || subscription.isLoading || methods.isLoading || customers.isLoading || pending.isLoading || plans.isLoading || !draftReady) return <Loading label="بنجهز صفحة الدفع..." />;
  for (const query of [tenant, testTenant, billingSettings, merchantCreatedAt, subscription, methods, customers, pending, plans]) if (query.error) return <ErrorBox error={query.error} onRetry={() => void query.refetch()} />;
  if (billingSettings.data?.free_mode === true) return <div dir="rtl" className="space-y-4"><Card className="space-y-3 border-emerald-500/40 p-5"><Pill tone="success">المنصة مجانية بالكامل</Pill><h1 className="font-bold">مش محتاج تقدم طلب دفع</h1><p className="text-sm text-muted-foreground">كل المميزات مفتوحة لحسابك بدون رسوم أو حد أقصى للعملاء. مدد اشتراكك السابقة محفوظة ومتوقفة مؤقتًا، ومش هيتم حذف أي بيانات.</p><Button className="mt-2" onClick={() => navigate({ to: "/subscription" })}>العودة لصفحة الاشتراك</Button></Card></div>;
  if (!method) return <div dir="rtl"><Card className="p-5"><h1 className="font-bold">الدفع غير متاح حاليًا</h1><p className="mt-2 text-sm text-muted-foreground">مفيش طريقة دفع مفعّلة دلوقتي. تواصل مع إدارة المنصة.</p><Button className="mt-4" onClick={() => navigate({ to: "/subscription" })}>رجوع</Button></Card></div>;

  return <div dir="rtl" className="mx-auto max-w-3xl space-y-5 pb-8">
    <div className="flex items-center justify-between gap-3">
      <Link to="/subscription" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowRight className="size-4"/> رجوع للاشتراك</Link>
      <Pill tone="info">دفع آمن ومراجعة يدوية</Pill>
    </div>
    <header className="space-y-1"><h1 className="text-2xl font-extrabold">إتمام طلب الاشتراك</h1><p className="text-sm text-muted-foreground">ثلاث خطوات قصيرة، ومفيش أي طلب بيتبعت قبل الخطوة الأخيرة.</p></header>
    <p className="text-sm font-semibold text-muted-foreground">الخطوة {step} من 3</p>
    {step === 1 && <>
    {!topUp && !lockedRenewal && <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted/70 p-1">
      <button type="button" onClick={() => setTerm("monthly")} className={`rounded-lg px-3 py-2 text-sm font-bold transition-colors ${effectiveTerm === "monthly" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>شهري</button>
      <button type="button" onClick={() => setTerm("annual")} className={`rounded-lg px-3 py-2 text-sm font-bold transition-colors ${effectiveTerm === "annual" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>ثانوي</button>
    </div>}
    {topUp ? <Card className="space-y-2 p-4 sm:p-6">
      <Label htmlFor="capacity-v2">عدد العملاء الإضافيين</Label>
      <Input id="capacity-v2" type="number" inputMode="numeric" min={1} step={1} value={capacity} onChange={event => setCapacity(digitsOnly(event.target.value))} placeholder="1"/>
      <p className="text-xs text-muted-foreground">{currentPlan ? `سعر العميل الإضافي في باقتك ${money(planRate(currentPlan))} شهريًا، ويُحسب بالتناسب على المدة المتبقية من اشتراكك.` : "يُحسب سعر العميل الإضافي بالتناسب على المدة المتبقية من اشتراكك."}</p>
      {!extraValid && <p className="text-xs text-destructive">اكتب عددًا صحيحًا يبدأ من عميل واحد.</p>}
      <div className="flex items-center justify-between gap-3 rounded-xl bg-primary/[0.06] p-3 text-sm"><span className="text-muted-foreground">المبلغ المطلوب</span><strong className="text-lg text-primary">{money(amount)}</strong></div>
    </Card> : lockedRenewal ? <Card className="space-y-2 p-4 sm:p-6">
      <Label>باقتك</Label>
      <div className="rounded-xl border border-primary/40 bg-primary/[0.06] p-4">
        <div className="flex items-center justify-between gap-2"><strong>{currentPlan?.name ?? "باقتك الحالية"}</strong><span className="font-bold text-primary">{money(currentPlan ? Number(currentPlan.monthly_price) : currentLimit * legacyUnitPrice)}</span></div>
        <p className="mt-1 text-sm text-muted-foreground">{chosen} عميل{currentPlan ? ` · سعة الباقة ${Number(currentPlan.customer_limit)} عميل` : ""} · كل المميزات</p>
      </div>
      <div className="flex items-center justify-between gap-3 rounded-xl bg-primary/[0.06] p-3 text-sm"><span className="text-muted-foreground">المبلغ المطلوب</span><strong className="text-lg text-primary">{money(amount)}</strong></div>
    </Card> : <div className="grid gap-3 sm:grid-cols-3">
      {planList.map((plan: any, index: number) => {
        const selected = planId === plan.id;
        const popular = index === 1;
        const termPrice = effectiveTerm === "annual"
          ? Math.round(Number(plan.monthly_price) * Number(plan.annual_paid_months ?? 12) * 100) / 100
          : Number(plan.monthly_price);
        return <div key={plan.id} className={`relative flex flex-col overflow-hidden rounded-2xl border bg-amber-50/70 p-4 shadow-[0_14px_34px_-22px_rgba(146,110,20,0.55)] dark:bg-amber-500/[0.07] ${selected ? "border-primary ring-1 ring-primary" : "border-amber-200/80 dark:border-amber-500/30"}`}>
          {effectiveTerm === "annual" && <span className="absolute left-0 top-4 inline-flex items-center gap-1 rounded-e-md bg-primary px-2 py-1 text-[11px] font-bold text-primary-foreground shadow-sm"><Gift className="size-3.5"/>شهر هدية</span>}
          {popular && <span className="mb-2 self-start text-[11px] font-bold text-amber-700">الأكثر اختيارًا</span>}

          <p className="relative flex items-baseline justify-center gap-1 text-primary"><span className="absolute start-0 top-0 text-[10px] font-extrabold tracking-wide text-amber-900 dark:text-amber-200">{plan.name}</span><span className="text-2xl font-extrabold">{money(termPrice)}</span><span className="text-xs font-semibold text-muted-foreground">{effectiveTerm === "annual" ? "سنة" : "شهر"}</span></p>
          <p className="mt-1 text-center text-xs text-muted-foreground">{Number(plan.customer_limit)} عميل</p>
          <ul className="mt-3 space-y-1.5 text-xs leading-5">
            <li className="flex items-start gap-1.5"><CheckCircle2 className="mt-1 size-3.5 shrink-0 text-primary"/><span>تضيف عملاء كمان في أي وقت بسعر {money(planRate(plan))} للعميل شهريًا</span></li>
            <li className="flex items-start gap-1.5"><CheckCircle2 className="mt-1 size-3.5 shrink-0 text-primary"/><span>المساعد الذكي</span></li>
            <li className="flex items-start gap-1.5"><CheckCircle2 className="mt-1 size-3.5 shrink-0 text-primary"/><span>ربط واتساب</span></li>
            <li className="flex items-start gap-1.5"><CheckCircle2 className="mt-1 size-3.5 shrink-0 text-primary"/><span>إصدار الفواتير تلقائيًا</span></li>
            <li className="flex items-start gap-1.5"><CheckCircle2 className="mt-1 size-3.5 shrink-0 text-primary"/><span>كل مميزات النظام</span></li>
          </ul>
          <Button type="button" className="mt-4 w-full" onClick={() => { setPlanId(plan.id); setStep(2); }}>{isChange ? "اختار الباقة" : "اشترك"}</Button>
        </div>;
      })}
      {!planList.length && <p className="text-xs text-destructive">الباقات غير متاحة حاليًا. تواصل مع إدارة المنصة.</p>}
    </div>}
    {!topUp && !lockedRenewal && selectedPlan && Number(selectedPlan.customer_limit) < customerCount && <p className="text-xs text-muted-foreground">عندك {customerCount} عميلًا غير مؤرشف، أكثر من سعة هذه الباقة. ستبقى سعتك {chosen} عميلًا.</p>}
    </>}
    {step === 2 && <>
    <Card className="space-y-3 p-4 sm:p-6">
      <div className="flex items-center gap-3"><span className="flex size-10 items-center justify-center rounded-xl bg-sky-500/10 text-sky-700"><Copy className="size-5"/></span><div><h2 className="font-bold">بيانات التحويل</h2><p className="text-xs text-muted-foreground">حوّل المبلغ الموضح بالأعلى إلى الحساب التالي</p></div></div>
      <div className="rounded-xl border bg-muted/30 p-4"><p className="text-xs text-muted-foreground">{method.name}</p><div className="mt-2 flex items-center justify-between gap-3"><strong dir="ltr" className="break-all text-xl font-extrabold">{method.account_number || "بيانات التحويل غير متاحة"}</strong><Button type="button" size="sm" variant="outline" disabled={!method.account_number} onClick={async () => { try { await navigator.clipboard.writeText(method.account_number); toast.success("تم نسخ بيانات التحويل"); } catch { toast.error("تعذر النسخ. انسخ الرقم يدويًا."); } }}>نسخ</Button></div>{method.instructions && <p className="mt-3 whitespace-pre-wrap border-t pt-3 text-sm text-muted-foreground">{method.instructions}</p>}</div>
      <div className="flex items-center justify-between gap-3 rounded-xl bg-primary/[0.06] p-3 text-sm"><span className="text-muted-foreground">المبلغ المطلوب تحويله</span><strong className="text-lg text-primary">{money(amount)}</strong></div>
      <div className="space-y-2"><Label htmlFor="transfer-from-v2">{bank ? "رقم الحساب البنكي المحوّل منه" : "رقم الهاتف المحوّل منه"}</Label><Input id="transfer-from-v2" dir="ltr" inputMode={bank ? "text" : "tel"} value={transferFrom} onChange={event => setTransferFrom(bank ? event.target.value : digitsOnly(event.target.value))} placeholder={bank ? "رقم الحساب" : "01xxxxxxxxx"}/></div>
    </Card>
    <Card className="space-y-4 p-4 sm:p-6">
      <div className="flex items-center gap-3"><span className="flex size-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-700"><UploadCloud className="size-5"/></span><div><h2 className="font-bold">إثبات التحويل</h2><p className="text-xs text-muted-foreground">اختار الصورة من المعرض، وهيترفع ويتحفظ قبل إرسال الطلب</p></div></div>
      <div className="space-y-2">
        <Label htmlFor="payment-proof-v2">اختار صورة إثبات التحويل من المعرض</Label>
        <div className="flex items-center gap-2 text-sm text-muted-foreground">{proofBusy ? <Loader2 className="size-4 animate-spin text-primary"/> : <UploadCloud className="size-4 text-primary"/>}<span>{proofBusy ? "جارٍ رفع الإثبات..." : proofPath ? "ارفع صورة أخرى لاستبدال الإثبات" : "صورة من معرض الصور أو الكاميرا"}</span></div>
        <input id="payment-proof-v2" type="file" accept="image/*" disabled={proofBusy || submit.isPending} onChange={event => { const file = event.currentTarget.files?.[0] ?? null; event.currentTarget.value = ""; void selectProof(file); }} className="flex h-11 w-full rounded-xl border border-input bg-card px-3 py-1 text-base shadow-sm file:me-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1 file:text-sm file:font-medium file:text-foreground md:text-sm" aria-label="اختار صورة إثبات التحويل" />
        <p className="text-xs text-muted-foreground">صور JPG · PNG · WEBP — حتى 5 ميجابايت</p>
      </div>
      {proofError && <p role="alert" className="text-sm text-destructive">{proofError}</p>}
      {proofPath && <div className="flex items-center gap-3 rounded-xl border bg-muted/30 p-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-background">{proofName.toLowerCase().endsWith(".pdf") ? <FileText className="size-5"/> : <FileImage className="size-5"/>}</span>
        <div className="min-w-0 flex-1"><p className="break-all text-sm font-semibold">{proofName || "إثبات التحويل"}</p><p className="mt-1 flex items-center gap-1 text-xs text-emerald-700"><CheckCircle2 className="size-3"/> تم الرفع والحفظ بنجاح</p></div>
        <Button type="button" size="icon" variant="ghost" aria-label="إزالة الإثبات" disabled={proofBusy || submit.isPending} onClick={() => void removeProof()}><X className="size-4"/></Button>
      </div>}
      {proofUrl && proofName && !proofName.toLowerCase().endsWith(".pdf") && <img src={proofUrl} alt="معاينة إثبات التحويل" className="mx-auto max-h-64 max-w-full rounded-xl border object-contain"/>}
      {proofUrl && proofName.toLowerCase().endsWith(".pdf") && <a href={proofUrl} target="_blank" rel="noreferrer" className="text-sm font-semibold text-primary underline">معاينة ملف PDF</a>}
      <div className="space-y-2"><Label htmlFor="payment-note-v2">ملاحظات إضافية (اختياري)</Label><Textarea id="payment-note-v2" rows={3} value={notes} onChange={event => setNotes(event.target.value)} placeholder="أي تفاصيل تساعدنا في مراجعة التحويل..."/></div>
    </Card>
      <div className="grid gap-2 sm:grid-cols-2"><Button type="button" variant="outline" onClick={() => setStep(1)}>رجوع</Button><Button type="button" disabled={!proofPath || !transferFrom.trim() || proofBusy} onClick={() => setStep(3)}>التالي: مراجعة الطلب</Button></div>
    </>}
    {step === 3 && <>
    <Card className="space-y-3 border-primary/30 p-4 sm:p-6">
      <div className="flex items-center gap-3"><span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><CheckCircle2 className="size-5"/></span><div><h2 className="font-bold">راجع طلبك قبل الإرسال</h2><p className="text-xs text-muted-foreground">مفيش أي حاجة اتبعتت للإدارة لسه.</p></div></div>
      <dl className="space-y-2 text-sm">
        <div className="flex items-center justify-between gap-3 border-b pb-2"><dt className="text-muted-foreground">نوع الطلب</dt><dd className="font-semibold">{requestType === "upgrade" ? "زيادة السعة" : requestType === "early_renew" ? "تجديد مبكر" : requestType === "renew" ? "تجديد" : "اشتراك جديد"}</dd></div>
        <div className="flex items-center justify-between gap-3 border-b pb-2"><dt className="text-muted-foreground">الباقة</dt><dd className="font-semibold">{pricingPlan?.name ?? "باقتك الحالية"}</dd></div>
        <div className="flex items-center justify-between gap-3 border-b pb-2"><dt className="text-muted-foreground">عدد العملاء</dt><dd className="font-semibold">{chosen}</dd></div>
        <div className="flex items-center justify-between gap-3 border-b pb-2"><dt className="text-muted-foreground">المدة</dt><dd className="font-semibold">{topUp ? "حسب المدة المتبقية" : effectiveTerm === "annual" ? "ثانوي · 13 شهر" : "شهري"}</dd></div>
        <div className="flex items-center justify-between gap-3 border-b pb-2"><dt className="text-muted-foreground">المبلغ</dt><dd className="font-bold text-primary">{money(amount)}</dd></div>
        <div className="flex items-center justify-between gap-3 border-b pb-2"><dt className="text-muted-foreground">{bank ? "الحساب المحوّل منه" : "الهاتف المحوّل منه"}</dt><dd dir="ltr" className="font-semibold">{transferFrom || "—"}</dd></div>
        <div className="flex items-center justify-between gap-3"><dt className="text-muted-foreground">إثبات التحويل</dt><dd className="max-w-[55%] break-all font-semibold">{proofName || "—"}</dd></div>
      </dl>
      {notes.trim() && <p className="rounded-lg bg-muted/50 p-2 text-xs text-muted-foreground">ملاحظاتك: {notes.trim()}</p>}
      {isChange && <div className="rounded-xl border border-primary/30 bg-primary/[0.06] p-3 text-sm">
        <p className="font-semibold">بتدفع {money(amount)} دلوقتي.</p>
        <p className="mt-1 text-muted-foreground">الباقة الجديدة تبدأ يوم {current?.ends_at ? fmtDate(current.ends_at) : "نهاية الفترة الحالية"}، وباقتك الحالية وحدودها وسعرها تفضل زي ما هي لحد اليوم ده.</p>
      </div>}
    </Card>
    <Card className="space-y-3 border-primary/30 p-4 sm:p-6">
      <div className="flex items-start justify-between gap-3"><div><h2 className="font-bold">تأكيد وإرسال الطلب</h2><p className="mt-1 text-xs text-muted-foreground">مش هيتم تفعيل الاشتراك إلا بعد مراجعة الإدارة واعتماد التحويل.</p></div><Pill tone={proofPath ? "success" : "warning"}>{proofPath ? "الإثبات جاهز" : "بانتظار الإثبات"}</Pill></div>
      {pending.data && <p className="rounded-lg bg-amber-500/10 p-3 text-sm text-amber-800">عندك بالفعل طلب قيد المراجعة. مش هينفع تبعت طلب تاني قبل قرار الإدارة.</p>}
      <Button className="w-full" size="lg" disabled={submit.isPending || proofBusy || !capacityValid || !proofPath || !transferFrom.trim() || !!pending.data || !method.account_number} onClick={() => submit.mutate()}>{submit.isPending ? <><RefreshCw className="ms-2 size-4 animate-spin"/> جارٍ إرسال الطلب...</> : "إرسال طلب الاشتراك"}</Button>
      <p className="text-center text-xs text-muted-foreground">ملف الإثبات محفوظ بالفعل؛ لو الصفحة اتقفلت تقدر ترجع تكمل من نفس المكان.</p>
    </Card>
      <Button type="button" variant="outline" className="w-full" onClick={() => setStep(2)}>رجوع لتعديل البيانات</Button>
    </>}
  </div>;
}
