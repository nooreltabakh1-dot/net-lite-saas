import { useEffect, useMemo, useState } from "react";
import { createFileRoute, redirect, useLocation, useNavigate, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Upload, RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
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

export function MerchantPlatformSubscription() {
  const navigate = useNavigate();
  const openRequestPage = (mode: string) => navigate({ to: "/subscription/request", search: { mode } as any });
  const location = useLocation();
  const requestPage = location.pathname.endsWith("/request");
  const requestMode = (location.search as Record<string, string | undefined>)["mode"] ?? null;
  const qc = useQueryClient();
  const [capacity, setCapacity] = useState("");
  const [step, setStep] = useState<1 | 2 | 3>(requestPage ? 2 : 1);
  // Both routes intentionally share this component. Reset the wizard whenever
  // navigation crosses between the overview and request routes so stale steps
  // cannot leak back into the overview after Back navigation.
  useEffect(() => {
    setStep(requestPage ? 2 : 1);
  }, [location.pathname, requestPage]);
  const [methodId, setMethodId] = useState("");
  const [transferFrom, setTransferFrom] = useState("");
  const [bankTransfer, setBankTransfer] = useState(false);
  const [proofPath, setProofPath] = useState<string | null>(null);
  const [proofName, setProofName] = useState("");
  const [proofUploading, setProofUploading] = useState(false);
  const [proofUploadError, setProofUploadError] = useState("");
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [draftReady, setDraftReady] = useState(false);
  const tenant = useQuery({ queryKey: ["platform-subscription-tenant"], queryFn: async () => {
    const { data, error } = await supabase.rpc("current_tenant_id");
    if (error) throw error;
    if (!data) throw new Error("تعذر تحديد حساب التاجر الحالي");
    return data as string;
  }, staleTime: 5 * 60_000 });
  const draftKey = tenant.data ? `net-lite-subscription-request:${tenant.data}` : null;
  // Save the request form for this browser tab; the proof is uploaded immediately
  // so only its private Storage path (never the image bytes) needs to survive reloads.
  useEffect(() => {
    if (!draftKey || !requestPage || draftReady) return;
    try {
      const raw = sessionStorage.getItem(draftKey);
      if (raw) {
        const draft = JSON.parse(raw) as { capacity?: string; transferFrom?: string; notes?: string; proofPath?: string | null; proofName?: string; step?: 2 | 3 };
        if (typeof draft.capacity === "string") setCapacity(draft.capacity);
        if (typeof draft.transferFrom === "string") setTransferFrom(draft.transferFrom);
        if (typeof draft.notes === "string") setNotes(draft.notes);
        if (typeof draft.proofPath === "string") setProofPath(draft.proofPath);
        if (typeof draft.proofName === "string") setProofName(draft.proofName);
        if (draft.step === 2 || draft.step === 3) setStep(draft.step);
      }
    } catch (error) { console.warn("Could not restore subscription request draft", error); }
    setDraftReady(true);
  }, [draftKey, requestPage, draftReady]);

  useEffect(() => {
    if (!draftKey || !requestPage || !draftReady) return;
    try { sessionStorage.setItem(draftKey, JSON.stringify({ capacity, transferFrom, notes, proofPath, proofName, step })); }
    catch (error) { console.warn("Could not persist subscription request draft", error); }
  }, [draftKey, requestPage, draftReady, capacity, transferFrom, notes, proofPath, proofName, step]);

  useEffect(() => {
    let active = true;
    if (!proofPath) { setProofPreviewUrl(null); return; }
    void supabase.storage.from("platform-subscription-proofs").createSignedUrl(proofPath, 60 * 60)
      .then(({ data, error }) => {
        if (error) throw error;
        if (active) setProofPreviewUrl(data.signedUrl);
      })
      .catch(error => { if (active) { setProofPreviewUrl(null); console.warn("Could not load subscription proof preview", error); } });
    return () => { active = false; };
  }, [proofPath]);

  async function handleProofSelection(file: File | null) {
    if (!file || !tenant.data) return;
    const extension = file.name.split(".").pop()?.toLowerCase() || "";
    const mimeByExtension: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf" };
    const contentType = ["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(file.type) ? file.type : mimeByExtension[extension];
    if (!contentType) { setProofUploadError("نوع الملف غير مدعوم. استخدم JPG أو PNG أو WEBP أو PDF."); return; }
    if (file.size > 5 * 1024 * 1024) { setProofUploadError("حجم الملف أكبر من 5 ميجابايت."); return; }

    setProofUploading(true);
    setProofUploadError("");
    try {
      const nextPath = tenant.data + "/" + crypto.randomUUID() + "." + (extension || "jpg");
      const uploaded = await supabase.storage.from("platform-subscription-proofs").upload(nextPath, file, { upsert: false, contentType });
      if (uploaded.error) throw uploaded.error;
      const previousPath = proofPath;
      setProofPath(nextPath);
      setProofName(file.name);
      if (previousPath) {
        const removed = await supabase.storage.from("platform-subscription-proofs").remove([previousPath]);
        if (removed.error) console.warn("Could not remove replaced unsubmitted proof", removed.error);
      }
      toast.success("تم رفع صورة الإثبات بنجاح");
    } catch (error) {
      console.error("Subscription proof upload failed", error);
      setProofUploadError(error instanceof Error ? error.message : "تعذر رفع الصورة. حاول مرة أخرى.");
      toast.error("تعذر رفع صورة الإثبات");
    } finally { setProofUploading(false); }
  }

  async function removeSelectedProof() {
    if (!proofPath) return;
    setProofUploading(true);
    try {
      const { error } = await supabase.storage.from("platform-subscription-proofs").remove([proofPath]);
      if (error) throw error;
      setProofPath(null); setProofName(""); setProofPreviewUrl(null); setProofUploadError("");
    } catch (error) {
      console.error("Could not remove unsubmitted subscription proof", error);
      toast.error("تعذر إزالة الصورة المرفوعة");
    } finally { setProofUploading(false); }
  }

  const testTenant = useQuery({ queryKey: ["platform-test-tenant", tenant.data], enabled: !!tenant.data, queryFn: async () => {
    const { data, error } = await supabase.rpc("is_platform_test_tenant");
    if (error) throw error;
    return data === true;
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
  const currentMonthlyPrice = active || expired ? limit : 0;
  const left = active ? daysLeft(current.ends_at) : 0;
  const pending = pendingRequest.data === true;
  const minimumCapacity = Math.max(10, customers.data ?? 0, active ? limit : 10);
  const renewalCapacityLocked = (active && requestMode === "early_renew") || (graceRenewal && requestMode === "renew");
  const capacityInputValue = renewalCapacityLocked ? String(limit) : capacity;
  const parsedCapacity = capacityInputValue.trim() === "" ? null : Number(capacityInputValue);
  const capacityValid = renewalCapacityLocked || (parsedCapacity !== null && Number.isInteger(parsedCapacity) && parsedCapacity >= minimumCapacity);
  const chosen = capacityValid && parsedCapacity !== null ? parsedCapacity : minimumCapacity;
  const totalDays = active && current?.starts_at && current?.ends_at ? Math.max(1, (new Date(current.ends_at).getTime() - new Date(current.starts_at).getTime()) / 86400000) : 30;
  const exactDaysLeft = active && current?.ends_at ? Math.max(0, (new Date(current.ends_at).getTime() - Date.now()) / 86400000) : 0;
  const amount = useMemo(() => {
    if (active && chosen > limit) return Math.round((chosen - limit) * exactDaysLeft / totalDays * 100) / 100;
    return chosen;
  }, [active, chosen, limit, exactDaysLeft, totalDays]);
  const kind = requestMode === "subscribe" ? "subscribe" : requestMode === "early_renew" ? "early_renew" : requestMode === "renew" ? "renew" : active ? (chosen > limit ? "upgrade" : "early_renew") : expired ? "renew" : "subscribe";
  const request = useMutation({
    mutationFn: async () => {
      if (!tenant.data) throw new Error("تعذر تحديد حساب التاجر");
      if (kind === "renew" && !graceRenewal) throw new Error("انتهت مهلة التجديد البالغة 30 يومًا. انتظر اكتمال الرجوع للخطة المجانية ثم قدم طلب اشتراك جديد.");
      if (!methodId) throw new Error("اختر طريقة الدفع");
      if (!proofPath) throw new Error("ارفع صورة إثبات التحويل الأول وانتظر اكتمال الرفع.");
      if (!transferFrom.trim()) throw new Error(bankTransfer ? "اكتب رقم الحساب البنكي الذي تم التحويل منه" : "اكتب رقم الهاتف الذي تم التحويل منه");
      if (!tenant.data) throw new Error("تعذر تحديد حساب التاجر");

      const user = await supabase.auth.getUser();
      if (!user.data.user) throw new Error("انتهت الجلسة؛ سجّل الدخول مرة أخرى");

      // The proof is already uploaded from the file picker; reuse that path.
      const storagePath = proofPath!;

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
          setProofPath(null); setProofName("");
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
      toast.success("تم إرسال طلب الاشتراك. ستراجعه إدارة المنصة قبل التفعيل.");
      setProofPath(null); setProofName(""); setProofPreviewUrl(null);
      setNotes(""); setTransferFrom("");
      if (draftKey) {
        try { sessionStorage.removeItem(draftKey); }
        catch (error) { console.warn("Could not clear subscription request draft", error); }
      }
      void qc.invalidateQueries({ queryKey: ["merchant-subscription-requests", tenant.data] });
      void qc.invalidateQueries({ queryKey: ["merchant-pending-subscription-request", tenant.data] });
      if (requestPage) navigate({ to: "/subscription" });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "تعذر إرسال طلب الاشتراك"),
  });

  if (tenant.isLoading || testTenant.isLoading) return <Loading label="جارٍ تحديد نوع الخطة..." />;
  if (tenant.error) return <ErrorBox error={tenant.error} onRetry={() => void tenant.refetch()} />;
  if (testTenant.error) return <ErrorBox error={testTenant.error} onRetry={() => void testTenant.refetch()} />;
  if (testTenant.data === true) return <div className="space-y-5" dir="rtl">
    <div><h1 className="text-2xl font-bold">الخطة التجريبية</h1><p className="mt-1 text-sm text-muted-foreground">حساب مخصص لاختبار تحديثات Net Lite قبل تعميمها.</p></div>
    <Card className="space-y-4 border-primary/30 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2"><h2 className="font-bold">حالة الحساب</h2><Pill tone="success">حساب اختبار مستقل</Pill></div>
      <div className="rounded-xl bg-primary/10 p-4"><p className="text-lg font-bold">الخطة التجريبية</p><p className="mt-1 text-sm text-muted-foreground">مفتوحة بلا حد أقصى للعملاء، وبدون رسوم أو تجديد أو طلبات دفع.</p></div>
      <ul className="space-y-2 text-sm"><li>✓ حد العملاء غير محدود.</li><li>✓ لا يوجد اشتراك مدفوع أو تاريخ انتهاء.</li><li>✓ لا تُنشأ طلبات دفع أو تجديد لهذا الحساب.</li><li>✓ مخصص لاختبار الميزات والتحديثات الجديدة.</li></ul>
      <p className="text-xs text-muted-foreground">بيانات هذا الحساب تظل خاصة به، ولا تختلط ببيانات حسابات التجار الأخرى.</p>
    </Card>
  </div>;
  if (subscription.isLoading || requests.isLoading || pendingRequest.isLoading || methods.isLoading || customers.isLoading) return <Loading label="جارٍ تحميل بيانات الاشتراك..." />;
  if (subscription.error) return <ErrorBox error={subscription.error} onRetry={() => void subscription.refetch()} />;
  if (requests.error) return <ErrorBox error={requests.error} onRetry={() => void requests.refetch()} />;
  if (pendingRequest.error) return <ErrorBox error={pendingRequest.error} onRetry={() => void pendingRequest.refetch()} />;
  if (methods.error) return <ErrorBox error={methods.error} onRetry={() => void methods.refetch()} />;
  if (customers.error) return <ErrorBox error={customers.error} onRetry={() => void customers.refetch()} />;
  const pct = active ? Math.min(100, Math.max(0, Math.round((1 - left / totalDays) * 100))) : 0;
  return <div className="space-y-5" dir="rtl">
    {!requestPage && <div className="mb-2 flex justify-start"><Link to="/dashboard" className="text-sm font-medium text-muted-foreground transition-colors hover:text-foreground">→ الرجوع للرئيسية</Link></div>}
    <div><h1 className="text-2xl font-bold">اشتراك المنصة</h1><p className="mt-1 text-sm text-muted-foreground">تابع عدد العملاء المسموح به وموعد انتهاء اشتراكك وطلبات الدفع.</p></div>
    {!requestPage && <Card className={`space-y-4 border p-4 sm:p-5 ${active ? "border-emerald-500/40 bg-emerald-500/[0.03]" : expired ? "border-destructive/40 bg-destructive/[0.03]" : trialActive ? "border-primary/40 bg-primary/[0.03]" : trialEnded ? "border-amber-500/40 bg-amber-500/[0.03]" : "border-muted-foreground/20 bg-muted/20"}`}>
      <div className="flex items-center justify-between gap-2"><h2 className="font-bold">حالة اشتراكك</h2><Pill tone={active ? "success" : expired ? "destructive" : "warning"}>{active ? "اشتراك مدفوع نشط" : expired ? "اشتراك منتهي" : trialActive ? "تجربة مجانية نشطة" : trialEnded ? "انتهت التجربة المجانية" : "الخطة المجانية"}</Pill></div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl bg-muted/60 p-3"><p className="text-xs text-muted-foreground">نوع الباقة</p><p className="mt-1 text-lg font-bold">{active ? "مدفوعة" : expired ? "منتهية" : trialActive ? "تجربة مجانية" : "مجانية"}</p></div>
        <div className="rounded-xl bg-muted/60 p-3"><p className="text-xs text-muted-foreground">الحد المسموح للعملاء</p><p className="mt-1 text-2xl font-bold">{limit}</p></div>
        <div className="rounded-xl bg-muted/60 p-3"><p className="text-xs text-muted-foreground">العملاء الذين أضفتهم</p><p className="mt-1 text-2xl font-bold">{customers.data ?? 0}</p></div>
        <div className="rounded-xl bg-muted/60 p-3"><p className="text-xs text-muted-foreground">سعر اشتراكك شهريًا</p><p className="mt-1 text-2xl font-bold">{money(currentMonthlyPrice)}</p><p className="mt-1 text-xs text-muted-foreground">{active || expired ? `${limit} عميل × 1 جنيه` : "الخطة المجانية"}</p></div>
      </div>
      {active ? <>
        <div className="flex items-center justify-between"><span className="text-sm font-semibold">الوقت المتبقي</span><strong className={left <= 5 ? "text-destructive" : "text-primary"}>{left} يوم</strong></div>
        <div className="h-3 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-all" style={{ width: pct + "%" }} /></div>
        <div className="flex justify-between text-xs text-muted-foreground"><span>البداية: {date(current.starts_at)}</span><span>الانتهاء: {date(current.ends_at)}</span></div>
      </> : trialActive ? <div className="rounded-xl border border-primary/20 bg-primary/10 p-3 text-sm"><p className="font-semibold">كل المزايا المتقدمة مفتوحة لك خلال التجربة المجانية لمدة 3 أيام.</p><p className="mt-1">متبقي تقريبًا {trialHoursLeft} ساعة على انتهاء التجربة. خلال الفترة دي تقدر تستخدم المساعد الذكي وربط واتساب، مع حد أقصى 10 عملاء ورصيدك المجاني 10 عملات محفوظ.</p></div> : trialEnded ? <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-3 text-sm"><p className="font-semibold text-amber-800 dark:text-amber-300">انتهت تجربتك المجانية لمدة 3 أيام، وانتقلت تلقائيًا إلى الخطة المجانية.</p><p className="mt-1 text-muted-foreground">هتفضل المزايا الأساسية متاحة لك، بحد أقصى 10 عملاء. المساعد الذكي وربط واتساب والمزايا المتقدمة هتتوقف بعد انتهاء التجربة، وتقدر ترجع تستخدمها عند الاشتراك في الخطة المدفوعة. مش هيتم خصم أي مبلغ تلقائيًا.</p></div> : <p className="text-sm text-muted-foreground">الخطة المجانية تسمح بإضافة 10 عملاء، وتشمل المزايا الأساسية. المزايا المتقدمة مثل المساعد الذكي وربط واتساب تحتاج تجربة سارية أو اشتراكًا مدفوعًا.</p>}
      {active && left <= 5 && <p className="rounded-xl bg-amber-500/10 p-3 text-sm text-amber-700">اشتراكك على وشك الانتهاء. يمكنك التجديد الآن دون فقدان الأيام المتبقية.</p>}
      {expired && <div className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive"><p>اشتراكك منتهي. بياناتك متاحة للعرض فقط، وجميع المزايا المدفوعة متوقفة.</p><p className="mt-1 font-semibold">{graceDaysLeft > 0 ? `بياناتك محفوظة بالكامل، ومتَبقّي ${graceDaysLeft} يوم على انتهاء مهلة التجديد.` : "انتهت مهلة الاحتفاظ؛ سيتم الرجوع للخطة المجانية والاحتفاظ بأقدم 10 عملاء فقط."}</p></div>}
    </Card>}

    {step === 1 && <Card className="space-y-4 p-4 sm:p-5">
      
      <div><h2 className="font-bold">ماذا تريد أن تفعل؟</h2><p className="mt-1 text-sm text-muted-foreground">اختر الخطوة المناسبة، وستظهر لك التفاصيل المطلوبة فقط.</p></div>
      {!active && <Button className="w-full" disabled={pending || (expired && !graceRenewal)} onClick={() => openRequestPage(expired ? "renew" : "subscribe")}>{expired ? (graceRenewal ? "جدد خلال مهلة الاحتفاظ" : "انتهت مهلة التجديد") : "اشترك في الخطة المدفوعة"}</Button>}
      {active && <div className="grid gap-2 sm:grid-cols-2"><Button className="w-full" disabled={pending} onClick={() => openRequestPage("upgrade")}>زيادة عدد العملاء</Button><Button className="w-full" variant="outline" disabled={pending} onClick={() => openRequestPage("early_renew")}>تجديد مبكر</Button></div>}
      {pending && <p className="text-center text-xs text-amber-700">لديك طلب اشتراك قيد المراجعة بالفعل. انتظر قرار الإدارة قبل إرسال طلب آخر.</p>}
      {!methods.data.length && <p className="text-center text-xs text-muted-foreground">طريقة الدفع غير متاحة حاليًا. تواصل مع إدارة المنصة.</p>}
    </Card>}
    {step === 2 && <Card className="space-y-4 p-4 sm:p-5">
      <div className="flex justify-start"><Button type="button" variant="outline" onClick={() => requestPage ? navigate({ to: "/subscription" }) : setStep(1)}>رجوع</Button></div>
      <div><p className="text-xs text-muted-foreground">الخطوة ٢ من ٣</p><h2 className="font-bold">{active ? (requestMode === "early_renew" ? "تفاصيل التجديد المبكر" : "تحديد تفاصيل الزيادة") : graceRenewal ? "استعادة اشتراكك السابق" : "تفاصيل الخطة المدفوعة"}</h2></div>
      <section className="space-y-3">
        <h3 className="text-base font-extrabold">مزايا الخطة المدفوعة</h3>
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-center">
          <p className="text-lg font-extrabold text-emerald-700 dark:text-emerald-300">العميل الواحد بجنيه واحد فقط شهريًا</p>
          <p className="mt-1 text-xs text-muted-foreground">ادفع على قد عدد العملاء اللي تختاره، بدون باقات إجبارية كبيرة.</p>
        </div>
        <ul className="grid gap-2 rounded-xl bg-muted/50 p-3 text-sm sm:grid-cols-2">
          <li>✓ مساعد ذكاء اصطناعي</li>
          <li>✓ ربط واتساب</li>
          <li>✓ دعم فني</li>
          <li>✓ تحديد عدد العملاء حسب اختيارك</li>
          <li>✓ تعدد الحسابات</li>
        </ul>
      </section>
      <div className="space-y-2">
        <Label htmlFor="customer-capacity">حدد عدد العملاء المطلوبين</Label>
        <Input id="customer-capacity" type="number" min={minimumCapacity} step={1} disabled={renewalCapacityLocked} value={capacityInputValue} placeholder={`اكتب عدد العملاء (الحد الأدنى ${minimumCapacity})`} onChange={e=>setCapacity(e.target.value)} />
        {!capacityValid && capacityInputValue.trim() === "" && <p className="text-xs text-muted-foreground">اكتب عدد العملاء المطلوب. الحد الأدنى 10 عملاء.</p>}
        {!capacityValid && capacityInputValue.trim() !== "" && <p className="text-xs text-destructive">لا يمكن اختيار أقل من {minimumCapacity} عميلًا، ويجب إدخال عدد صحيح.</p>}
      </div>
      {active && <p className="text-xs text-muted-foreground">{requestMode === "early_renew" ? `سيتم تجديد نفس السعة الحالية (${limit} عميل) لمدة شهر إضافي يبدأ بعد انتهاء اشتراكك الحالي.` : `حدك الحالي ${limit} عميل. اكتب عددًا أكبر لطلب زيادة السعة فقط.`}</p>}
      {graceRenewal && <p className="text-xs text-muted-foreground">سيتم استعادة سعتك المدفوعة السابقة ({limit} عميل) كما كانت، مع الاحتفاظ بكل بياناتك خلال مهلة التجديد.</p>}
      {!active && !graceRenewal && (customers.data ?? 0) > 10 && <p className="text-xs text-muted-foreground">لديك {customers.data} عميلًا غير مؤرشف. عند الاشتراك الجديد يجب ألا تقل السعة عن عدد عملائك الحاليين.</p>}
      <div className="rounded-xl border p-3"><div className="flex items-center justify-between text-sm"><span>المبلغ المطلوب تحويله</span><strong className="text-xl text-primary">{capacityValid ? money(amount) : "—"}</strong></div><p className="mt-1 text-xs text-muted-foreground">{!capacityValid ? "أدخل عدد العملاء أولًا ليظهر مبلغ التحويل المطلوب." : kind === "upgrade" ? "قيمة زيادة السعة حتى موعد انتهاء اشتراكك الحالي." : kind === "early_renew" ? "قيمة تجديد شهر كامل، يبدأ بعد انتهاء اشتراكك الحالي." : "قيمة اشتراك شهر واحد، بسعر جنيه واحد لكل عميل."}</p></div>
      <Button className="w-full" disabled={!capacityValid || !!pending || methods.data.length===0 || (kind === "renew" && !graceRenewal)} onClick={() => setStep(3)}>متابعة للدفع</Button>
    </Card>}
    {step === 3 && <Card className="space-y-4 p-4 sm:p-5">
      <div className="flex justify-start"><Button type="button" variant="outline" onClick={() => setStep(2)}>رجوع</Button></div>
      <div><p className="text-xs text-muted-foreground">الخطوة ٣ من ٣</p><h2 className="font-bold">استكمال طلب الاشتراك</h2><p className="mt-1 text-xs text-muted-foreground">المبلغ المطلوب تحويله: {money(amount)} · {chosen} عميل · جنيه واحد لكل عميل شهريًا</p></div>
      <section className="space-y-3 rounded-xl border border-sky-500/30 bg-sky-500/10 p-4">
        <h3 className="font-extrabold text-sky-800 dark:text-sky-200">طريقة الدفع</h3>
        {selectedMethod ? <div className="space-y-2 rounded-lg bg-background/80 p-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0"><p className="font-bold">{selectedMethod.name}</p><p className="mt-1 break-all text-lg font-extrabold" dir="ltr">{selectedMethod.account_number || "بيانات التحويل غير متاحة"}</p></div>
            <Button type="button" size="sm" variant="outline" disabled={!selectedMethod.account_number} onClick={() => { void navigator.clipboard.writeText(selectedMethod.account_number); toast.success("تم نسخ رقم التحويل"); }}>نسخ</Button>
          </div>
          {selectedMethod.instructions && <p className="whitespace-pre-wrap border-t pt-2 text-sm text-muted-foreground">{selectedMethod.instructions}</p>}
        </div> : <p className="rounded-lg bg-background/80 p-3 text-sm text-muted-foreground">طريقة الدفع غير متاحة حاليًا. تواصل مع إدارة المنصة.</p>}
      </section>
      <section className="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
        <h3 className="font-extrabold text-emerald-800 dark:text-emerald-200">إثبات التحويل</h3>
        <div className="space-y-2"><Label htmlFor="transfer-from">{bankTransfer ? "رقم الحساب البنكي الذي تم التحويل منه" : "رقم الهاتف الذي تم التحويل منه"}</Label><Input id="transfer-from" inputMode={bankTransfer ? "text" : "tel"} dir="ltr" value={transferFrom} onChange={e=>setTransferFrom(e.target.value)} placeholder={bankTransfer ? "اكتب رقم الحساب البنكي" : "01xxxxxxxxx"} /></div>
<div className="space-y-3">
          <Label htmlFor="proof">إرفاق صورة إثبات التحويل (أو ملف PDF)</Label>
          <input id="proof" type="file" accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf" disabled={proofUploading || request.isPending} onChange={e => { const input=e.currentTarget; const file=input.files?.item(0) ?? null; input.value=""; void handleProofSelection(file); }} className="flex h-11 w-full rounded-xl border border-input bg-card px-3 py-1 text-base shadow-sm file:me-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1 file:text-sm file:font-medium file:text-foreground md:text-sm" />
          {proofUploading && <p role="status" className="text-xs text-primary">جارٍ رفع الصورة إلى المنصة...</p>}
          {proofUploadError && <p role="alert" className="text-xs text-destructive">{proofUploadError}</p>}
          {proofPath && <div className="space-y-2 rounded-lg border bg-background p-3">
            {proofPreviewUrl && /\.(jpg|jpeg|png|webp)$/i.test(proofName) && <img src={proofPreviewUrl} alt="معاينة إثبات التحويل" className="mx-auto max-h-56 max-w-full rounded-lg object-contain" />}
            <p className="break-all text-center text-sm font-semibold">{proofName || "تم رفع إثبات التحويل"}</p>
            <p className="text-center text-xs text-emerald-700">تم رفع الملف وحفظه. تقدر تكمل إرسال الطلب.</p>
            <Button type="button" size="sm" variant="outline" disabled={proofUploading || request.isPending} onClick={() => void removeSelectedProof()}>إزالة الصورة المرفوعة</Button>
          </div>}
        </div>
        <div className="space-y-2"><Label htmlFor="payment-notes">ملاحظات إضافية (اختياري)</Label><Textarea id="payment-notes" value={notes} onChange={e=>setNotes(e.target.value)} rows={2} /></div>
        <Button className="w-full" disabled={request.isPending || proofUploading || !draftReady || !!pending || methods.data.length===0 || !methodId || !proofPath} onClick={()=>request.mutate()}>{request.isPending?<RefreshCw className="ms-2 size-4 animate-spin"/>:proofUploading?<RefreshCw className="ms-2 size-4 animate-spin"/>:<Upload className="ms-2 size-4"/>} {proofUploading ? "جارٍ رفع الصورة..." : "إرسال طلب الاشتراك"}</Button>
      </section>
      {pending&&<p className="text-center text-xs text-amber-700">لديك طلب اشتراك قيد المراجعة بالفعل. انتظر قرار الإدارة قبل إرسال طلب آخر.</p>}
    </Card>}
    {!requestPage && step === 1 && <Card className="space-y-3 p-4 sm:p-5"><h2 className="font-bold">طلبات الاشتراك السابقة</h2>{!requests.data?.length?<p className="text-sm text-muted-foreground">لا توجد طلبات سابقة.</p>:requests.data.slice(0, 2).map((r:any)=><div key={r.id} className="flex items-center justify-between gap-3 border-b pb-3 last:border-0"><div className="min-w-0"><p className="text-sm font-semibold">{r.request_type==="upgrade"?"زيادة عدد العملاء":r.request_type==="early_renew"?"تجديد مبكر":r.request_type==="renew"?"تجديد اشتراك":"اشتراك جديد"} · {r.requested_customer_limit} عميل</p><p className="text-xs text-muted-foreground">{date(r.created_at)} · {money(Number(r.amount))}</p>{r.admin_note&&<p className="mt-1 text-xs text-muted-foreground">{r.admin_note}</p>}</div><Pill tone={r.status==="approved"?"success":r.status==="rejected"?"destructive":"warning"}>{r.status==="approved"?"مقبول":r.status==="rejected"?"مرفوض":"قيد المراجعة"}</Pill></div> )}</Card>}
  </div>;
}
