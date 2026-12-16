import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowRight, CheckCircle2, Copy, FileImage, FileText, ImagePlus, Loader2, RefreshCw, UploadCloud, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { notifyOwnerOfSubscriptionRequest } from "@/lib/push.functions";
import { Card, ErrorBox, Loading, Pill } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const db = supabase as any;
const DRAFT_PREFIX = "net-lite-payment-v2:";
const money = (n: number) => new Intl.NumberFormat("ar-EG-u-nu-latn", { maximumFractionDigits: 2 }).format(n) + " جنيه";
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
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf",
};

export function SubscriptionPaymentRequest() {
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const mode = (location.search as Record<string, string | undefined>).mode ?? "";
  const [capacity, setCapacity] = useState("");
  const [transferFrom, setTransferFrom] = useState("");
  const [notes, setNotes] = useState("");
  const [proofPath, setProofPath] = useState("");
  const [proofName, setProofName] = useState("");
  const [proofUrl, setProofUrl] = useState("");
  const [proofBusy, setProofBusy] = useState(false);
  const [proofError, setProofError] = useState("");
  const [draftReady, setDraftReady] = useState(false);
  const [diagnosticPath, setDiagnosticPath] = useState("");
  const [diagnosticName, setDiagnosticName] = useState("");
  const [diagnosticUrl, setDiagnosticUrl] = useState("");
  const [diagnosticBusy, setDiagnosticBusy] = useState(false);
  const [diagnosticError, setDiagnosticError] = useState("");

  const tenant = useQuery({
    queryKey: ["payment-v2-tenant"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("current_tenant_id");
      if (error) throw error;
      if (!data) throw new Error("تعذر تحديد حساب التاجر الحالي");
      return data as string;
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
  const minCapacity = Math.max(10, customers.data ?? 0, active ? currentLimit : 10);
  const lockedRenewal = (active && mode === "early_renew") || (graceRenewal && mode === "renew");
  const inputCapacity = lockedRenewal ? String(currentLimit) : capacity;
  const parsed = inputCapacity.trim() === "" ? null : Number(inputCapacity);
  const capacityValid = lockedRenewal || (parsed !== null && Number.isInteger(parsed) && parsed >= minCapacity);
  const chosen = capacityValid && parsed !== null ? parsed : minCapacity;
  const totalDays = active && current?.starts_at && current?.ends_at ? Math.max(1, (new Date(current.ends_at).getTime() - new Date(current.starts_at).getTime()) / 86400000) : 30;
  const daysLeft = active && current?.ends_at ? Math.max(0, (new Date(current.ends_at).getTime() - Date.now()) / 86400000) : 0;
  const amount = useMemo(() => active && chosen > currentLimit
    ? Math.round((chosen - currentLimit) * daysLeft / totalDays * 100) / 100
    : chosen, [active, chosen, currentLimit, daysLeft, totalDays]);
  const requestType = mode === "subscribe" ? "subscribe" : mode === "early_renew" ? "early_renew" : mode === "renew" ? "renew" : active ? (chosen > currentLimit ? "upgrade" : "early_renew") : expired ? "renew" : "subscribe";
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
    const mime = allowedTypes[file.type] ? file.type : (ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext === "pdf" ? "application/pdf" : "");
    if (!mime || !allowedTypes[mime]) { setProofError("الملف غير مدعوم. اختار صورة JPG أو PNG أو WEBP أو ملف PDF."); return; }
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

  async function uploadDiagnosticImage(file: File | null) {
    if (!file) return;
    setDiagnosticError("");
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    const mime = file.type || (extension === "jpg" || extension === "jpeg" ? "image/jpeg" : extension === "png" ? "image/png" : extension === "webp" ? "image/webp" : "");
    const extensions: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
    if (!extensions[mime]) { setDiagnosticError("اختار صورة JPG أو PNG أو WEBP فقط."); return; }
    if (file.size > 5 * 1024 * 1024) { setDiagnosticError("حجم الصورة لازم يكون 5 ميجابايت أو أقل."); return; }
    if (!tenantId) { setDiagnosticError("تعذر تحديد حساب التاجر. حدّث الصفحة وحاول تاني."); return; }

    setDiagnosticBusy(true);
    try {
      if (diagnosticPath) {
        const { error: cleanupError } = await supabase.storage.from("platform-subscription-proofs").remove([diagnosticPath]);
        if (cleanupError) throw new Error("تعذر تنظيف صورة الاختبار السابقة: " + cleanupError.message);
      }
      setDiagnosticPath("");
      setDiagnosticName("");
      setDiagnosticUrl("");
      const path = tenantId + "/diagnostic-" + crypto.randomUUID() + "." + extensions[mime];
      const { error } = await supabase.storage.from("platform-subscription-proofs").upload(path, file, { upsert: false, contentType: mime });
      if (error) throw new Error("فشل رفع الصورة للتخزين: " + error.message);
      setDiagnosticPath(path);
      setDiagnosticName(file.name);
      const { data, error: urlError } = await supabase.storage.from("platform-subscription-proofs").createSignedUrl(path, 300);
      if (urlError || !data?.signedUrl) throw new Error("الصورة اترفعت، لكن تعذر فتح رابط معاينتها: " + (urlError?.message ?? "خطأ غير معروف"));
      setDiagnosticUrl(data.signedUrl);
      toast.success("نجح رفع الصورة التجريبية إلى التخزين.");
    } catch (error) {
      setDiagnosticError(error instanceof Error ? error.message : "تعذر رفع الصورة التجريبية.");
    } finally { setDiagnosticBusy(false); }
  }

  async function removeDiagnosticImage() {
    if (!diagnosticPath) return;
    setDiagnosticBusy(true);
    try {
      const { error } = await supabase.storage.from("platform-subscription-proofs").remove([diagnosticPath]);
      if (error) throw error;
      setDiagnosticPath("");
      setDiagnosticName("");
      setDiagnosticUrl("");
      toast.success("تم حذف صورة الاختبار.");
    } catch (error) {
      setDiagnosticError(error instanceof Error ? error.message : "تعذر حذف صورة الاختبار.");
    } finally { setDiagnosticBusy(false); }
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
      if (pending.data) throw new Error("لديك طلب قيد المراجعة بالفعل.");
      if (!proofPath) throw new Error("ارفع إثبات التحويل الأول وانتظر اكتمال رفعه.");
      if (!transferFrom.trim()) throw new Error(bank ? "اكتب رقم الحساب الذي تم التحويل منه." : "اكتب رقم الهاتف الذي تم التحويل منه.");
      const user = await supabase.auth.getUser();
      if (!user.data.user) throw new Error("انتهت الجلسة. سجّل الدخول مرة أخرى.");
      const { data: proofCheck, error: proofError } = await supabase.storage.from("platform-subscription-proofs").createSignedUrl(proofPath, 60);
      if (proofError || !proofCheck?.signedUrl) throw new Error("تعذر التحقق من ملف الإثبات المرفوع. ارفعه مرة أخرى.");
      const { data, error } = await db.from("platform_subscription_requests").insert({
        tenant_id: tenantId,
        requested_by: user.data.user.id,
        request_type: requestType,
        requested_customer_limit: chosen,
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
      toast.success("وصل طلبك وإثبات التحويل بنجاح. هتقدر تتابع المراجعة من صفحة الاشتراك.");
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
  if (tenant.isLoading || testTenant.isLoading || subscription.isLoading || methods.isLoading || customers.isLoading || pending.isLoading || !draftReady) return <Loading label="بنجهز صفحة الدفع..." />;
  for (const query of [tenant, testTenant, subscription, methods, customers, pending]) if (query.error) return <ErrorBox error={query.error} onRetry={() => void query.refetch()} />;
  if (!method) return <div dir="rtl"><Card className="p-5"><h1 className="font-bold">الدفع غير متاح حاليًا</h1><p className="mt-2 text-sm text-muted-foreground">مفيش طريقة دفع مفعّلة دلوقتي. تواصل مع إدارة المنصة.</p><Button className="mt-4" onClick={() => navigate({ to: "/subscription" })}>رجوع</Button></Card></div>;

  return <div dir="rtl" className="mx-auto max-w-3xl space-y-5 pb-8">
    <div className="flex items-center justify-between gap-3">
      <Link to="/subscription" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowRight className="size-4"/> رجوع للاشتراك</Link>
      <Pill tone="info">دفع آمن ومراجعة يدوية</Pill>
    </div>
    <header className="space-y-1"><h1 className="text-2xl font-extrabold">إتمام طلب الاشتراك</h1><p className="text-sm text-muted-foreground">هنمشي معاك خطوة بخطوة، وإثبات التحويل بيتحفظ بمجرد رفعه.</p></header>

    <Card className="space-y-4 p-4 sm:p-6">
      <div className="flex items-center gap-3"><span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><CheckCircle2 className="size-5"/></span><div><h2 className="font-bold">ملخص طلبك</h2><p className="text-xs text-muted-foreground">راجع التفاصيل قبل التحويل</p></div></div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-xl bg-muted/60 p-3"><p className="text-xs text-muted-foreground">عدد العملاء</p><p className="mt-1 text-xl font-bold">{chosen}</p></div>
        <div className="rounded-xl bg-muted/60 p-3"><p className="text-xs text-muted-foreground">المبلغ المطلوب</p><p className="mt-1 text-xl font-bold text-primary">{money(amount)}</p></div>
        <div className="col-span-2 rounded-xl bg-muted/60 p-3 sm:col-span-1"><p className="text-xs text-muted-foreground">نوع الطلب</p><p className="mt-1 font-bold">{requestType === "upgrade" ? "زيادة السعة" : requestType === "early_renew" ? "تجديد مبكر" : requestType === "renew" ? "تجديد الاشتراك" : "اشتراك جديد"}</p></div>
      </div>
      <div className="space-y-2"><Label htmlFor="capacity-v2">عدد العملاء المطلوب</Label><Input id="capacity-v2" type="number" min={minCapacity} step={1} disabled={lockedRenewal} value={inputCapacity} onChange={event => setCapacity(event.target.value)} placeholder={String(minCapacity)}/><p className="text-xs text-muted-foreground">الحد الأدنى {minCapacity} عميل. سعر العميل جنيه واحد شهريًا. {active ? "زيادة السعة الحالية تُحسب نسبيًا حتى نهاية الاشتراك." : "الاشتراك يبدأ بعد موافقة الإدارة."}</p>{!capacityValid && <p className="text-xs text-destructive">اكتب عددًا صحيحًا لا يقل عن {minCapacity}.</p>}</div>
    </Card>

    <Card className="space-y-3 p-4 sm:p-6">
      <div className="flex items-center gap-3"><span className="flex size-10 items-center justify-center rounded-xl bg-sky-500/10 text-sky-700"><Copy className="size-5"/></span><div><h2 className="font-bold">بيانات التحويل</h2><p className="text-xs text-muted-foreground">حوّل المبلغ الموضح بالأعلى إلى الحساب التالي</p></div></div>
      <div className="rounded-xl border bg-muted/30 p-4"><p className="text-xs text-muted-foreground">{method.name}</p><div className="mt-2 flex items-center justify-between gap-3"><strong dir="ltr" className="break-all text-xl font-extrabold">{method.account_number || "بيانات التحويل غير متاحة"}</strong><Button type="button" size="sm" variant="outline" disabled={!method.account_number} onClick={async () => { try { await navigator.clipboard.writeText(method.account_number); toast.success("تم نسخ بيانات التحويل"); } catch { toast.error("تعذر النسخ. انسخ الرقم يدويًا."); } }}>نسخ</Button></div>{method.instructions && <p className="mt-3 whitespace-pre-wrap border-t pt-3 text-sm text-muted-foreground">{method.instructions}</p>}</div>
      <div className="space-y-2"><Label htmlFor="transfer-from-v2">{bank ? "رقم الحساب البنكي المحوّل منه" : "رقم الهاتف المحوّل منه"}</Label><Input id="transfer-from-v2" dir="ltr" inputMode={bank ? "text" : "tel"} value={transferFrom} onChange={event => setTransferFrom(event.target.value)} placeholder={bank ? "رقم الحساب" : "01xxxxxxxxx"}/></div>
    </Card>

    <Card className="space-y-3 border-dashed p-4 sm:p-5">
      <div className="flex items-center gap-3"><span className="flex size-10 items-center justify-center rounded-xl bg-violet-500/10 text-violet-700"><ImagePlus className="size-5"/></span><div><h2 className="font-bold">اختبار رفع صورة مستقل</h2><p className="text-xs text-muted-foreground">اختبار مباشر للتخزين فقط، من غير إنشاء طلب دفع أو ربط الصورة بأي سجل.</p></div></div>
      <label htmlFor="payment-upload-diagnostic" className="flex min-h-24 cursor-pointer items-center justify-center gap-3 rounded-xl border-2 border-dashed border-violet-500/40 bg-violet-500/[0.03] p-4 text-center hover:bg-violet-500/[0.07]">
        {diagnosticBusy ? <Loader2 className="size-6 animate-spin text-violet-600"/> : <ImagePlus className="size-6 text-violet-600"/>}
        <span className="font-semibold">{diagnosticBusy ? "جارٍ تنفيذ الاختبار..." : diagnosticPath ? "اختار صورة تانية للاختبار" : "اختار صورة عادية وارفعها للموقع"}</span>
        <input id="payment-upload-diagnostic" type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" className="sr-only" disabled={diagnosticBusy} onChange={event => { const file = event.currentTarget.files?.[0] ?? null; event.currentTarget.value = ""; void uploadDiagnosticImage(file); }}/>
      </label>
      {diagnosticError && <p role="alert" className="text-sm text-destructive">{diagnosticError}</p>}
      {diagnosticPath && <div className="space-y-2 rounded-xl border bg-muted/30 p-3">
        <div className="flex items-center justify-between gap-3"><div className="min-w-0"><p className="text-sm font-semibold text-emerald-700">تم رفع الصورة بنجاح</p><p className="break-all text-xs text-muted-foreground">{diagnosticName}</p></div><Button type="button" size="sm" variant="outline" disabled={diagnosticBusy} onClick={() => void removeDiagnosticImage()}>حذف صورة الاختبار</Button></div>
        {diagnosticUrl && <img src={diagnosticUrl} alt="معاينة صورة الاختبار المرفوعة" className="mx-auto max-h-56 max-w-full rounded-lg border object-contain"/>}
      </div>}
      <p className="text-xs text-muted-foreground">الصورة بتترفع في مساحة التخزين الخاصة بإثباتات الدفع داخل مجلد حسابك، ومش بتدخل في أي طلب اشتراك.</p>
    </Card>

    <Card className="space-y-4 p-4 sm:p-6">
      <div className="flex items-center gap-3"><span className="flex size-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-700"><UploadCloud className="size-5"/></span><div><h2 className="font-bold">إثبات التحويل</h2><p className="text-xs text-muted-foreground">اختار الصورة من المعرض، وهيترفع ويتحفظ قبل إرسال الطلب</p></div></div>
      <label htmlFor="payment-proof-v2" className="flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-primary/40 bg-primary/[0.03] p-5 text-center transition-colors hover:bg-primary/[0.07]">
        {proofBusy ? <Loader2 className="size-8 animate-spin text-primary"/> : <UploadCloud className="size-8 text-primary"/>}
        <span className="font-bold">{proofBusy ? "جارٍ رفع الإثبات..." : proofPath ? "ارفع ملفًا آخر لاستبدال الإثبات" : "اضغط لاختيار صورة الإثبات"}</span>
        <span className="text-xs text-muted-foreground">صور JPG · PNG · WEBP — حتى 5 ميجابايت</span>
        <input id="payment-proof-v2" type="file" accept="image/*" className="sr-only" disabled={proofBusy || submit.isPending} onChange={event => { const file = event.currentTarget.files?.[0] ?? null; event.currentTarget.value = ""; void selectProof(file); }}/>
      </label>
      <div className="mt-2 text-center">
        <label htmlFor="payment-proof-pdf-v2" className="cursor-pointer text-sm font-medium text-primary underline">لو إثباتك PDF اختاره من هنا</label>
        <input id="payment-proof-pdf-v2" type="file" accept="application/pdf,.pdf" className="sr-only" disabled={proofBusy || submit.isPending} onChange={event => { const file = event.currentTarget.files?.[0] ?? null; event.currentTarget.value = ""; void selectProof(file); }}/>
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

    <Card className="space-y-3 border-primary/30 p-4 sm:p-6">
      <div className="flex items-start justify-between gap-3"><div><h2 className="font-bold">تأكيد وإرسال الطلب</h2><p className="mt-1 text-xs text-muted-foreground">مش هيتم تفعيل الاشتراك إلا بعد مراجعة الإدارة واعتماد التحويل.</p></div><Pill tone={proofPath ? "success" : "warning"}>{proofPath ? "الإثبات جاهز" : "بانتظار الإثبات"}</Pill></div>
      {pending.data && <p className="rounded-lg bg-amber-500/10 p-3 text-sm text-amber-800">عندك بالفعل طلب قيد المراجعة. مش هينفع تبعت طلب تاني قبل قرار الإدارة.</p>}
      <Button className="w-full" size="lg" disabled={submit.isPending || proofBusy || !capacityValid || !proofPath || !transferFrom.trim() || !!pending.data || !method.account_number} onClick={() => submit.mutate()}>{submit.isPending ? <><RefreshCw className="ms-2 size-4 animate-spin"/> جارٍ إرسال الطلب...</> : "إرسال طلب الاشتراك"}</Button>
      <p className="text-center text-xs text-muted-foreground">ملف الإثبات محفوظ بالفعل؛ لو الصفحة اتقفلت تقدر ترجع تكمل من نفس المكان.</p>
    </Card>
  </div>;
}
