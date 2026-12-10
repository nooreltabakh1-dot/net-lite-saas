import { supabase } from "@/integrations/supabase/client";

type OwnerCache = { value: boolean; expiresAt: number };

let ownerCache: OwnerCache | null = null;
let ownerRequest: Promise<boolean> | null = null;

/**
 * Reuse the owner check across route transitions so platform navigation does
 * not issue a fresh permission RPC for every section. Database RLS remains
 * the actual authorization boundary for all protected data and mutations.
 */
export async function isPlatformOwner(): Promise<boolean> {
  if (ownerCache && ownerCache.expiresAt > Date.now()) return ownerCache.value;
  if (ownerRequest) return ownerRequest;

  ownerRequest = (async () => {
    const { data, error } = await supabase.rpc("is_owner");
    if (error) throw error;
    const value = data === true;
    ownerCache = { value, expiresAt: Date.now() + 15_000 };
    return value;
  })();

  try {
    return await ownerRequest;
  } finally {
    ownerRequest = null;
  }
}
