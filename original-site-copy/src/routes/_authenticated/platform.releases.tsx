import { useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ArrowRight, CirclePause } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getPlatformOwnerTenantId, isPlatformOwner } from "@/lib/platform-access";
import { Card, ErrorBox, Loading, Pill } from "@/components/app/common";
import { Button } from "@/components/ui/button";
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
type MaintenanceSetting = { enabled: boolean; message: string; exempt_tenant_ids: string[]; available?: boolean };

export function PlatformReleases({ embedded = false }: { embedded?: boolean } = {}) {
  const db = supabase as any;
  const qc = useQueryClient();
  const [maintenanceDraft, setMaintenanceDraft] = useState<MaintenanceSetting | null>(null);
  const directoryNamesFn = useServerFn(getPlatformMerchantDirectoryNames);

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

  const maintenanceTenantOptions = maintenanceTenants.data ?? [];
  const selectedMaintenanceAccountIds = maintenanceTenantOptions
    .filter((account) => account.tenantIds.some((tenantId) => maintenanceValue.exempt_tenant_ids.includes(tenantId)))
    .map((account) => account.id);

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

  if (maintenanceTenants.isLoading || maintenance.isLoading) return <Loading label="جارٍ تحميل إعدادات التحديثات..." />;
  if (maintenanceTenants.error) return <ErrorBox error={maintenanceTenants.error} onRetry={() => void maintenanceTenants.refetch()} />;
  if (maintenance.error) return <ErrorBox error={maintenance.error} onRetry={() => void maintenance.refetch()} />;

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

  </div>;
}
