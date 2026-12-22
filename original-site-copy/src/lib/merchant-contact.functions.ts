/**
 * The merchant's own name and WhatsApp number, read and saved from settings.
 *
 * The number saved here is the one the platform contacts the merchant on, so
 * every later message reads it fresh from the tenant row: an edit applies to
 * the next send with no copy kept anywhere else.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { validateMerchantContact } from "./merchant-contact";

type Ctx = {
  supabase: { rpc: (name: "is_tenant_admin" | "current_tenant_id") => PromiseLike<{ data: any; error?: any }> };
};

async function currentTenantId(context: unknown): Promise<string> {
  const ctx = context as Ctx;
  const admin = await ctx.supabase.rpc("is_tenant_admin");
  if (admin.error) throw new Error(admin.error.message);
  if (admin.data !== true) throw new Error("غير مسموح");
  const tenant = await ctx.supabase.rpc("current_tenant_id");
  if (tenant.error || typeof tenant.data !== "string" || !tenant.data) {
    throw new Error("تعذر تحديد النشاط الحالي");
  }
  return tenant.data as string;
}

export const getMerchantContact = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const tenantId = await currentTenantId(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as { from: (table: string) => any };
    const { data, error } = await db
      .from("tenants")
      .select("contact_name,contact_phone")
      .eq("id", tenantId)
      .maybeSingle();
    if (error) throw new Error("تعذر قراءة بياناتك: " + error.message);
    return {
      name: (data?.contact_name as string | null) ?? "",
      phone: (data?.contact_phone as string | null) ?? "",
    };
  });

export const saveMerchantContact = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { name: string; phone: string }) =>
    z.object({ name: z.string().max(160), phone: z.string().max(30) }).parse(input))
  .handler(async ({ data, context }) => {
    const tenantId = await currentTenantId(context);
    const validation = validateMerchantContact(data.name, data.phone);
    if (!validation.ok) throw new Error(validation.message);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as { from: (table: string) => any };
    const { error } = await db
      .from("tenants")
      .update({
        contact_name: validation.name,
        contact_phone: validation.phone,
        updated_at: new Date().toISOString(),
      })
      .eq("id", tenantId);
    if (error) throw new Error("تعذر حفظ بياناتك: " + error.message);
    return { ok: true, name: validation.name, phone: validation.phone };
  });
