export type TenantPremiumAccess = {
  allowed: boolean;
  trialEndsAt: string | null;
  isTrial: boolean;
};

export async function getTenantPremiumAccess(
  supabase: { from: (table: string) => any },
  tenantId: string,
): Promise<TenantPremiumAccess> {
  const { data, error } = await supabase
    .from("platform_subscriptions")
    .select("status,ends_at,trial_ends_at")
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (error) throw new Error("تعذر التحقق من صلاحيات مزايا الاشتراك");
  const now = Date.now();
  const paid = data?.status === "active" && !!data.ends_at && new Date(data.ends_at).getTime() > now;
  const trial = !!data?.trial_ends_at && new Date(data.trial_ends_at).getTime() > now;
  return {
    allowed: paid || trial,
    trialEndsAt: trial ? data.trial_ends_at : null,
    isTrial: !paid && trial,
  };
}
