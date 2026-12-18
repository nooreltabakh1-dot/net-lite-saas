export type TenantPremiumAccess = {
  allowed: boolean;
  trialEndsAt: string | null;
  isTrial: boolean;
};

async function isPlatformTestTenant(tenantId: string): Promise<boolean> {
  // Read the owner-controlled test tenant setting server-side so this also
  // works for trusted webhook processing, which has no authenticated user JWT.
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await (supabaseAdmin as any)
    .from("platform_release_settings")
    .select("test_tenant_id")
    .eq("id", true)
    .maybeSingle();

  if (error) throw new Error("تعذر التحقق من صلاحيات حساب الاختبار");
  return data?.test_tenant_id === tenantId;
}

export async function getTenantPremiumAccess(
  supabase: { from: (table: string) => any },
  tenantId: string,
): Promise<TenantPremiumAccess> {
  // The single owner-selected test tenant receives premium features
  // independently of merchant billing and trial expiry.
  if (await isPlatformTestTenant(tenantId)) {
    return { allowed: true, trialEndsAt: null, isTrial: false };
  }

  // The owner can temporarily unlock every merchant without mutating
  // individual subscription states or trial dates.
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: billingSettings, error: billingSettingsError } = await (supabaseAdmin as any)
    .from("platform_billing_settings")
    .select("free_mode")
    .eq("id", true)
    .maybeSingle();

  if (billingSettingsError) throw new Error("تعذر التحقق من حالة مجانية المنصة");
  if (billingSettings?.free_mode === true) {
    return { allowed: true, trialEndsAt: null, isTrial: false };
  }

  const { data, error } = await supabase
    .from("platform_subscriptions")
    .select("status,ends_at,trial_ends_at")
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (error) throw new Error("تعذر التحقق من صلاحيات مزايا الاشتراك");
  const now = Date.now();
  const paid = data?.status === "active" && !!data.ends_at && new Date(data.ends_at).getTime() > now;
  const trial = data?.status === "free" && !!data.trial_ends_at && new Date(data.trial_ends_at).getTime() > now;
  return {
    allowed: paid || trial,
    trialEndsAt: trial ? data.trial_ends_at : null,
    isTrial: !paid && trial,
  };
}
