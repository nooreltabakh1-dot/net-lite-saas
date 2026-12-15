import { useMemo, useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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

export const Route = createFileRoute("/_authenticated/platform/releases")({
  beforeLoad: async () => { if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" }); },
  head: () => ({ meta: [{ title: "إدارة التحديثات | إدارة المنصة" }] }),
  component: PlatformReleases,
});

type TenantOption = { id: string; name: string; slug: string; status: string };
type ReleaseSetting = { id: boolean; test_tenant_id: string | null };
type FeatureRollout = { id: string; feature_key: string; title: string; description: string; status: "testing" | "released" | "disabled"; updated_at: string };

export function PlatformReleases({ embedded = false }: { embedded?: boolean } = {}) {
  const db = supabase as any;
  const qc = useQueryClient();
  const [featureKey, setFeatureKey] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");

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

  if (tenants.isLoading || settings.isLoading || rollouts.isLoading) return <Loading label="جارٍ تحميل إعدادات التحديثات..." />;
  if (tenants.error) return <ErrorBox error={tenants.error} onRetry={() => void tenants.refetch()} />;
  if (settings.error) return <ErrorBox error={settings.error} onRetry={() => void settings.refetch()} />;
  if (rollouts.error) return <ErrorBox error={rollouts.error} onRetry={() => void rollouts.refetch()} />;

  return <div className="space-y-6" dir="rtl">
    <div>
      {!embedded && <Link to="/platform" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><ArrowRight className="size-3"/> الرجوع للنظرة العامة</Link>}
      <h1 className="text-2xl font-bold">إدارة التحديثات</h1>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">اختبر الميزات الجديدة على حساب تاجر واحد أولًا، ثم عمّمها على التجار بعد اعتمادك.</p>
    </div>

    <Card className="space-y-4 p-4 sm:p-5">
      <div className="flex items-center gap-2"><FlaskConical className="size-5 text-primary"/><h2 className="font-bold">حساب التاجر المخصص للاختبار</h2></div>
      <p className="text-sm text-muted-foreground">اختر حساب تاجر نشطًا ليكون أول من يحصل على الميزات التي نضعها في وضع الاختبار. حساب المالك نفسه غير متاح للاختيار.</p>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <div className="space-y-2">
          <Label htmlFor="release-test-tenant">حساب الاختبار</Label>
          <select id="release-test-tenant" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={settings.data?.test_tenant_id ?? ""} onChange={(event) => saveTestTenant.mutate(event.target.value)} disabled={saveTestTenant.isPending || tenants.data.length === 0}>
            <option value="">اختر حساب تاجر</option>
            {tenants.data.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.name} — {tenant.status === "active" ? "نشط" : "تجريبي"}</option>)}
          </select>
        </div>
        <div className="rounded-lg bg-muted px-3 py-2 text-sm">
          {selectedTenant ? <><span className="font-semibold">{selectedTenant.name}</span><span className="ms-2 text-xs text-muted-foreground">حساب الاختبار الحالي</span></> : "لم يتم تحديد حساب اختبار بعد"}
        </div>
      </div>
      {tenants.data.length === 0 && <p className="text-xs text-muted-foreground">لا توجد حسابات تجار نشطة متاحة للاختيار حاليًا.</p>}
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
      {rollouts.data.length === 0 ? <EmptyState title="لا توجد ميزات مسجلة بعد" hint="أضف أول ميزة تريد اختبارها تدريجيًا."/> : rollouts.data.map((feature) => (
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
