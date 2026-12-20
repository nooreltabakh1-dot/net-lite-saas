import { useMemo, useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ArrowRight, Beaker, Check, CirclePause, Flag, FlaskConical, Plus, Rocket, ShieldCheck, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getPlatformOwnerTenantId, isPlatformOwner } from "@/lib/platform-access";
import { formatDateTime } from "@/lib/rules";
import { Card, ErrorBox, Loading, EmptyState, Pill } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DEFAULT_PLATFORM_MAINTENANCE_MESSAGE } from "@/lib/platform-maintenance";
import { getPlatformMerchantDirectoryNames } from "@/lib/platform-merchant.functions";

export const Route = createFileRoute("/_authenticated/platform/releases")({
  beforeLoad: async () => { if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" }); },
  head: () => ({ meta: [{ title: "إدارة التحديثات | إدارة المنصة" }] }),
  component: PlatformReleases,
});

type TenantOption = { id: string; name: string; slug: string; status: string };
type MaintenanceAccountOption = { id: string; name: string; status: string; tenantIds: string[] };
type ReleaseSetting = { id: boolean; test_tenant_id: string | null };
type MaintenanceSetting = { enabled: boolean; message: string; exempt_tenant_ids: string[]; available?: boolean };
type FeatureRollout = { id: string; feature_key: string; title: string; description: string; status: "testing" | "released" | "disabled"; updated_at: string };

export function PlatformReleases({ embedded = false }: { embedded?: boolean } = {}) {
  const db = supabase as any;
  const qc = useQueryClient();
  const [featureKey, setFeatureKey] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [maintenanceDraft, setMaintenanceDraft] = useState<MaintenanceSetting | null>(null);
  const directoryNamesFn = useServerFn(getPlatformMerchantDirectoryNames);

  const tenants = useQuery({
    queryKey: ["platform-release-test-tenants"],
    queryFn: async () => {
      const ownerTenantId = await getPlatformOwnerTenantId();
      const { data, error } = await db.from("tenants")
        .select("id,name,slug,status")
        .eq("status", "active")
        .neq("id", ownerTenantId)
        .order("name");
      if (error) throw error;
      return (data ?? []) as TenantOption[];
    },
    staleTime: 60_000,
  });
  const maintenanceTenants = useQuery({
    queryKey: ["platform-maintenance-tenants"],
    queryFn: async () => {
      const ownerTenantId = await getPlatformOwnerTenantId();
      const { data, error } = await db.from("tenants")
        .select("id,name,slug,status")
        .neq("id", ownerTenantId)
        .order("name")
        .limit(5000);
      if (error) throw error;
      const tenantRows = (data ?? []) as TenantOption[];
      const tenantIds = tenantRows.map((tenant) => tenant.id);
      const accountNames = tenantIds.length
        ? await directoryNamesFn({ data: { tenantIds } })
        : [];
      const accountByTenant = new Map((accountNames ?? []).map((row: any) => [row.tenant_id, row]));
      const grouped = new Map<string, MaintenanceAccountOption>();
      for (const tenant of tenantRows) {
        const account: any = accountByTenant.get(tenant.id);
        // Group only by the immutable authenticated user ID. Never merge
        // unrelated accounts merely because their email addresses match.
        const accountId = account?.owner_user_id || `tenant:${tenant.id}`;
        const existing = grouped.get(accountId);
        if (existing) {
          existing.tenantIds.push(tenant.id);
          if (tenant.status === "active") existing.status = "active";
          continue;
        }
        grouped.set(accountId, {
          id: accountId,
          name: account?.account_name || tenant.name,
          status: tenant.status,
          tenantIds: [tenant.id],
        });
      }
      return [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name, "ar"));
    },
    staleTime: 60_000,
  });
  const maintenance = useQuery({
    queryKey: ["platform-maintenance-settings"],
    queryFn: async () => {
      const { data, error } = await db.rpc("get_platform_maintenance_settings");
      if (error) {
        const migrationMissing = error.code === "PGRST202" || error.code === "42883";
        if (migrationMissing) {
          return {
            enabled: false,
            message: DEFAULT_PLATFORM_MAINTENANCE_MESSAGE,
            exempt_tenant_ids: [],
            available: false,
          } satisfies MaintenanceSetting;
        }
        throw error;
      }
      const row = Array.isArray(data) ? data[0] : data;
      return {
        enabled: row?.enabled === true,
        message: typeof row?.message === "string" && row.message.trim()
          ? row.message
          : DEFAULT_PLATFORM_MAINTENANCE_MESSAGE,
        exempt_tenant_ids: Array.isArray(row?.exempt_tenant_ids) ? row.exempt_tenant_ids : [],
        available: true,
      } satisfies MaintenanceSetting;
    },
    staleTime: 15_000,
  });
  const maintenanceValue: MaintenanceSetting = maintenanceDraft ?? maintenance.data ?? {
    enabled: false,
    message: DEFAULT_PLATFORM_MAINTENANCE_MESSAGE,
    exempt_tenant_ids: [],
    available: false,
  };

  const settings = useQuery({
    queryKey: ["platform-release-settings"],
    queryFn: async () => {
      const { data, error } = await db.from("platform_release_settings")
        .select("id,test_tenant_id").eq("id", true).maybeSingle();
      if (error) throw error;
      return data as ReleaseSetting | null;
    },
    staleTime: 60_000,
  });
  const rollouts = useQuery({
    queryKey: ["platform-feature-rollouts"],
    queryFn: async () => {
      const { data, error } = await db.from("platform_feature_rollouts")
        .select("id,feature_key,title,description,status,updated_at")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as FeatureRollout[];
    },
    staleTime: 30_000,
  });

  const testTenantOptions = tenants.data ?? [];
  const maintenanceTenantOptions = maintenanceTenants.data ?? [];
  const selectedMaintenanceAccountIds = maintenanceTenantOptions
    .filter((account) => account.tenantIds.some((tenantId) => maintenanceValue.exempt_tenant_ids.includes(tenantId)))
    .map((account) => account.id);
  const featureRollouts = rollouts.data ?? [];

  const selectedTenant = useMemo(
    () => tenants.data?.find((tenant) => tenant.id === settings.data?.test_tenant_id) ?? null,
    [tenants.data, settings.data?.test_tenant_id],
  );

  const saveTestTenant = useMutation({
    mutationFn: async (tenantId: string) => {
      if (!tenantId || !tenants.data?.some((tenant) => tenant.id === tenantId)) {
        throw new Error("اختر حساب تاجر نشطًا من القائمة.");
      }
      const { error } = await db.from("platform_release_settings").upsert({
        id: true, test_tenant_id: tenantId, updated_at: new Date().toISOString(),
        updated_by: (await supabase.auth.getUser()).data.user?.id ?? null,
      }, { onConflict: "id" });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("تم حفظ حساب الاختبار المخصص.");
      await qc.invalidateQueries({ queryKey: ["platform-release-settings"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر حفظ حساب الاختبار."),
  });

  const saveMaintenance = useMutation({
    mutationFn: async (value: MaintenanceSetting) => {
      if (value.message.trim().length < 10 || value.message.trim().length > 500) {
        throw new Error("رسالة الصيانة لازم تكون من 10 إلى 500 حرف.");
      }
      const { error } = await db.rpc("set_platform_maintenance", {
        p_enabled: value.enabled,
        p_message: value.message.trim(),
        p_exempt_tenant_ids: value.exempt_tenant_ids,
      });
      if (error) throw error;

      // Confirm the committed values before reporting success to the owner.
      const { data, error: verifyError } = await db.rpc("get_platform_maintenance_settings");
      if (verifyError) throw verifyError;
      const saved = Array.isArray(data) ? data[0] : data;
      const savedIds = Array.isArray(saved?.exempt_tenant_ids)
        ? [...saved.exempt_tenant_ids].sort()
        : [];
      const requestedIds = [...value.exempt_tenant_ids].sort();
      if (saved?.enabled !== value.enabled || saved?.message !== value.message.trim() ||
          savedIds.length !== requestedIds.length ||
          savedIds.some((id, index) => id !== requestedIds[index])) {
        throw new Error("قاعدة البيانات لم تُرجع نفس إعدادات الصيانة التي تم إرسالها. لم نؤكد تطبيق التغيير.");
      }
    },
    onSuccess: async () => {
      setMaintenanceDraft(null);
      toast.success("تم حفظ إعدادات الصيانة وتطبيقها.");
      await qc.invalidateQueries({ queryKey: ["platform-maintenance-settings"] });
    },
    onError: (error) => {
      const detail = error as { code?: string; message?: string; details?: string; hint?: string };
      if (detail.code === "42501") {
        toast.error("تم رفض الحفظ أمنيًا: جلسة مالك المنصة غير مكتملة. سجّل الدخول وأكمل التحقق بخطوتين (TOTP)، ثم حاول مجددًا.");
        return;
      }
      if (detail.code === "22023" && detail.message) { toast.error(detail.message); return; }
      if (detail.code === "PGRST202") {
        toast.error("دالة حفظ الصيانة غير متاحة في قاعدة البيانات الحالية. يلزم تحديث Migration.");
        return;
      }
      const message = [detail.message, detail.details, detail.hint].filter(Boolean).join(" — ");
      toast.error(message || "تعذر حفظ إعدادات الصيانة. لم يتم تأكيد تطبيق التغيير.");
    },
  });

  const createFeature = useMutation({
    mutationFn: async () => {
      const key = featureKey.trim().toLowerCase();
      if (!/^[a-z][a-z0-9_]{1,62}$/.test(key)) {
        throw new Error("مفتاح الميزة يجب أن يبدأ بحرف إنجليزي ويحتوي على حروف صغيرة أو أرقام أو _ فقط.");
      }
      if (title.trim().length < 2) throw new Error("اكتب اسمًا واضحًا للميزة.");
      const { error } = await db.from("platform_feature_rollouts").insert({
        feature_key: key, title: title.trim(), description: description.trim(),
        status: "disabled", created_by: (await supabase.auth.getUser()).data.user?.id ?? null,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setFeatureKey(""); setTitle(""); setDescription("");
      toast.success("تمت إضافة الميزة. ابدأها بوضع الاختبار بعد ربطها برمجيًا بمفتاحها.");
      await qc.invalidateQueries({ queryKey: ["platform-feature-rollouts"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذرت إضافة الميزة."),
  });

  const updateFeature = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: FeatureRollout["status"] }) => {
      if (status === "testing" && !settings.data?.test_tenant_id) {
        throw new Error("حدد حساب الاختبار أولًا قبل تفعيل وضع التجربة.");
      }
      const { error } = await db.from("platform_feature_rollouts").update({
        status, updated_at: new Date().toISOString(),
        updated_by: (await supabase.auth.getUser()).data.user?.id ?? null,
      }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("تم تحديث حالة الميزة.");
      await qc.invalidateQueries({ queryKey: ["platform-feature-rollouts"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر تحديث الميزة."),
  });


  const deleteFeature = useMutation({
    mutationFn: async ({ id }: { id: string }) => {
      const { error } = await db.from("platform_feature_rollouts").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("تم حذف التحديث من سجل الإطلاق وإيقافه.");
      await qc.invalidateQueries({ queryKey: ["platform-feature-rollouts"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر حذف التحديث."),
  });

  if (tenants.isLoading || maintenanceTenants.isLoading || settings.isLoading || maintenance.isLoading || rollouts.isLoading) return <Loading label="جارٍ تحميل إعدادات التحديثات..." />;
  if (tenants.error) return <ErrorBox error={tenants.error} onRetry={() => void tenants.refetch()} />;
  if (maintenanceTenants.error) return <ErrorBox error={maintenanceTenants.error} onRetry={() => void maintenanceTenants.refetch()} />;
  if (maintenance.error) return <ErrorBox error={maintenance.error} onRetry={() => void maintenance.refetch()} />;
  if (settings.error) return <ErrorBox error={settings.error} onRetry={() => void settings.refetch()} />;
  if (rollouts.error) return <ErrorBox error={rollouts.error} onRetry={() => void rollouts.refetch()} />;

  return <div className="space-y-6" dir="rtl">
    <div>
      {!embedded && <Link to="/platform" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><ArrowRight className="size-3"/> الرجوع للنظرة العامة</Link>}
      <h1 className="text-2xl font-bold">إدارة التحديثات</h1>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">اختبر الميزات الجديدة على حساب تاجر واحد أولًا، ثم عمّمها على التجار بعد اعتمادك.</p>
    </div>

    <Card className="space-y-4 border-primary/20 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2"><CirclePause className="size-5 text-primary"/><h2 className="font-bold">وضع صيانة الموقع</h2></div>
        <Pill tone={maintenanceValue.enabled ? "warning" : "success"}>{maintenanceValue.enabled ? "الصيانة مفعّلة" : "الموقع يعمل بشكل طبيعي"}</Pill>
      </div>
      <p className="text-sm leading-6 text-muted-foreground">
        عند التفعيل، لن يظهر للتجار غير المستثنين أي جزء من الموقع أو بياناته، حتى مع وجود جلسة دخول مفتوحة. المالك والتجار المحددون في قائمة الاستثناءات يواصلون الاستخدام بشكل طبيعي.
      </p>
      {!maintenanceValue.available && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs leading-6 text-muted-foreground">
          إعداد الصيانة جاهز في واجهة الإدارة، لكن يلزم تطبيق Migration قاعدة البيانات أولًا حتى يمكن حفظ الإعداد وتفعيله.
        </p>
      )}
      <label className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
        <span className="text-sm font-semibold">إيقاف الموقع عن التجار غير المستثنين</span>
        <input
          type="checkbox"
          className="size-5 accent-primary"
          checked={maintenanceValue.enabled}
          disabled={!maintenanceValue.available || saveMaintenance.isPending}
          onChange={(event) => setMaintenanceDraft({ ...maintenanceValue, enabled: event.target.checked })}
        />
      </label>
      <div className="space-y-2">
        <Label htmlFor="platform-maintenance-message">رسالة الصيانة التي ستظهر للتجار</Label>
        <Textarea
          id="platform-maintenance-message"
          value={maintenanceValue.message}
          onChange={(event) => setMaintenanceDraft({ ...maintenanceValue, message: event.target.value })}
          rows={4}
          maxLength={500}
          disabled={!maintenanceValue.available || saveMaintenance.isPending}
        />
        <p className="text-[11px] text-muted-foreground">{maintenanceValue.message.length}/500 حرف</p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="platform-maintenance-exemptions">التجار المستثنون من الصيانة</Label>
        <select
          id="platform-maintenance-exemptions"
          multiple
          value={selectedMaintenanceAccountIds}
          onChange={(event) => {
            const selectedAccountIds = Array.from(event.currentTarget.selectedOptions, (option) => option.value);
            const selectedTenantIds = maintenanceTenantOptions
              .filter((account) => selectedAccountIds.includes(account.id))
              .flatMap((account) => account.tenantIds);
            setMaintenanceDraft({ ...maintenanceValue, exempt_tenant_ids: [...new Set(selectedTenantIds)] });
          }}
          disabled={!maintenanceValue.available || saveMaintenance.isPending}
          className="min-h-44 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
        >
          {maintenanceTenantOptions.map((account) => (
            <option key={account.id} value={account.id}>
              {account.name} — {account.status === "active" ? "نشط" : account.status === "trial" ? "تجريبي" : account.status}
              {account.tenantIds.length > 1 ? ` (عدد الأنشطة: ${account.tenantIds.length})` : ""}
            </option>
          ))}
        </select>
        <p className="text-[11px] leading-5 text-muted-foreground">
          تقدر تختار أكثر من تاجر بالضغط على كل اسم. عدم اختيار أي تاجر يعني إيقاف الموقع عن الجميع ما عدا المالك.
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
        <p className="text-xs text-muted-foreground">عدد الحسابات المستثناة: {selectedMaintenanceAccountIds.length}</p>
        <Button
          disabled={!maintenanceValue.available || saveMaintenance.isPending}
          onClick={() => {
            if (maintenanceValue.enabled && !window.confirm("تأكيد تشغيل وضع الصيانة؟ سيتم منع كل التجار غير الموجودين في قائمة الاستثناءات من الوصول إلى الموقع وبياناته.")) return;
            saveMaintenance.mutate(maintenanceValue);
          }}
        >
          {saveMaintenance.isPending ? "جارٍ الحفظ..." : "حفظ وتطبيق إعدادات الصيانة"}
        </Button>
      </div>
    </Card>

    <Card className="space-y-4 p-4 sm:p-5">
      <div className="flex items-center gap-2"><FlaskConical className="size-5 text-primary"/><h2 className="font-bold">حساب التاجر المخصص للاختبار</h2></div>
      <p className="text-sm text-muted-foreground">اختر حساب تاجر نشطًا ليكون أول من يحصل على الميزات التي نضعها في وضع الاختبار. حساب المالك نفسه غير متاح للاختيار.</p>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <div className="space-y-2">
          <Label htmlFor="release-test-tenant">حساب الاختبار</Label>
          <select id="release-test-tenant" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={settings.data?.test_tenant_id ?? ""} onChange={(event) => saveTestTenant.mutate(event.target.value)} disabled={saveTestTenant.isPending || testTenantOptions.length === 0}>
            <option value="">اختر حساب تاجر</option>
            {testTenantOptions.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.name} — {tenant.status === "active" ? "نشط" : "تجريبي"}</option>)}
          </select>
        </div>
        <div className="rounded-lg bg-muted px-3 py-2 text-sm">
          {selectedTenant ? <><span className="font-semibold">{selectedTenant.name}</span><span className="ms-2 text-xs text-muted-foreground">حساب الاختبار الحالي</span></> : "لم يتم تحديد حساب اختبار بعد"}
        </div>
      </div>
      {testTenantOptions.length === 0 && <p className="text-xs text-muted-foreground">لا توجد حسابات تجار نشطة متاحة للاختيار حاليًا.</p>}
      <p className="flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="size-4"/> الاختيار محفوظ في قاعدة البيانات ولا يغيّر حساب المالك أو عضويات التجار.</p>
    </Card>

    <Card className="space-y-4 p-4 sm:p-5">
      <div className="flex items-center gap-2"><Plus className="size-5 text-primary"/><h2 className="font-bold">تسجيل ميزة جديدة للتحديث</h2></div>
      <p className="text-xs leading-5 text-muted-foreground">كل ميزة تحتاج مفتاحًا برمجيًا ثابتًا. إضافتها هنا تسجل خطة الإطلاق فقط؛ يجب أن يربط المطور سلوك الميزة بهذا المفتاح قبل أن يظهر الاختلاف للتاجر.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2"><Label htmlFor="release-feature-title">اسم الميزة</Label><Input id="release-feature-title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="مثال: تقرير العملاء الجديد"/></div>
        <div className="space-y-2"><Label htmlFor="release-feature-key">المفتاح البرمجي</Label><Input id="release-feature-key" dir="ltr" value={featureKey} onChange={(event) => setFeatureKey(event.target.value)} placeholder="new_customer_report"/></div>
      </div>
      <div className="space-y-2"><Label htmlFor="release-feature-description">وصف مختصر</Label><Textarea id="release-feature-description" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="ما الذي سيتغير في هذه الميزة؟" rows={3}/></div>
      <div className="flex justify-end"><Button onClick={() => createFeature.mutate()} disabled={createFeature.isPending || !title.trim() || !featureKey.trim()}><Plus className="ms-2 size-4"/> إضافة الميزة</Button></div>
    </Card>

    <section className="space-y-3">
      <div className="flex items-center gap-2"><Flag className="size-5 text-primary"/><h2 className="font-bold">خطة إطلاق الميزات</h2></div>
      {featureRollouts.length === 0 ? <EmptyState title="لا توجد ميزات مسجلة بعد" hint="أضف أول ميزة تريد اختبارها تدريجيًا."/> : featureRollouts.map((feature) => (
        <Card key={feature.id} className="space-y-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0"><h3 className="font-bold">{feature.title}</h3><p className="mt-1 text-xs text-muted-foreground" dir="ltr">{feature.feature_key}</p>{feature.description && <p className="mt-2 text-sm text-muted-foreground">{feature.description}</p>}</div>
            <Pill tone={feature.status === "released" ? "success" : feature.status === "testing" ? "warning" : "muted"}>{feature.status === "released" ? "معممة على التجار" : feature.status === "testing" ? "تجربة على حسابك" : "متوقفة"}</Pill>
          </div>
          <div className="flex flex-wrap gap-2 border-t pt-3">
            <Button size="sm" variant={feature.status === "testing" ? "default" : "outline"} disabled={updateFeature.isPending || !settings.data?.test_tenant_id || feature.status === "testing"} onClick={() => updateFeature.mutate({id: feature.id, status: "testing"})}><Beaker className="ms-1 size-4"/> اختبار على حسابك</Button>
            <Button size="sm" disabled={updateFeature.isPending || feature.status === "released"} onClick={() => { if (window.confirm("تأكيد تعميم هذه الميزة على جميع حسابات التجار؟ تأكد من اختبارها وربط المفتاح البرمجي بها أولًا.")) updateFeature.mutate({id: feature.id, status: "released"}); }}><Rocket className="ms-1 size-4"/> تعميم على التجار</Button>
            <Button size="sm" variant="outline" disabled={updateFeature.isPending || feature.status === "disabled"} onClick={() => updateFeature.mutate({id: feature.id, status: "disabled"})}><CirclePause className="ms-1 size-4"/> إيقاف الميزة</Button>
            <Button size="sm" variant="destructive" disabled={deleteFeature.isPending || updateFeature.isPending} onClick={() => { if (window.confirm("تأكيد حذف التحديث نهائيًا من سجل الإطلاق؟ إذا كان قيد الاختبار أو معمّمًا فسيتم إيقافه لجميع التجار. كود الميزة البرمجي لن يُحذف من الموقع.")) deleteFeature.mutate({id: feature.id}); }}><Trash2 className="ms-1 size-4"/> حذف التحديث</Button>
            {feature.status === "released" && <span className="flex items-center gap-1 text-xs text-success"><Check className="size-4"/> مفعّلة لجميع التجار</span>}
          </div>
          <p className="text-[11px] text-muted-foreground">آخر تعديل: {formatDateTime(feature.updated_at)}</p>
        </Card>
      ))}
    </section>

    <Card className="border-amber-500/30 bg-amber-500/5 p-4">
      <p className="text-sm font-semibold">تنبيه مهم بخصوص نوع التحديث</p>
      <p className="mt-1 text-xs leading-6 text-muted-foreground">هذا النظام يتحكم في إظهار الميزات التي تم ربطها بمفاتيح Feature Flags. تحديثات الكود الأساسية تصل إلى بيئة التشغيل عند النشر، لذلك سنختبر البناء والتوافق أولًا، وننشر التغييرات غير المفعّلة خلف المفاتيح. تغييرات قاعدة البيانات يجب أن تكون متوافقة مع الإصدار السابق. هذا القسم لا يبدّل نسخة الكود كاملة لتاجر واحد.</p>
    </Card>
  </div>;
}
