import { supabase } from "@/integrations/supabase/client";

/**
 * Check a registered staged feature for the current merchant.
 * The database resolves the signed-in tenant and never exposes rollout settings.
 * Platform-owner accounts intentionally receive false.
 */
export async function isPlatformFeatureEnabled(featureKey: string): Promise<boolean> {
  const key = featureKey.trim();
  if (!/^[a-z][a-z0-9_]{1,62}$/.test(key)) return false;
  const { data, error } = await supabase.rpc("is_platform_feature_enabled", {
    p_feature_key: key,
  });
  if (error) throw error;
  return data === true;
}
