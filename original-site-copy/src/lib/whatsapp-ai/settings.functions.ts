import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { getTenantPremiumAccess } from "@/lib/platform-trial.server";

/**
 * The merchant's single control for the WhatsApp AI auto-reply.
 *
 * One boolean per section, off by default. There is deliberately nothing else
 * to configure: no per-conversation switches, no per-customer settings.
 */

type Ctx = {
  supabase: {
    rpc: (fn: "is_tenant_admin" | "current_tenant_id") => PromiseLike<{ data: any; error?: any }>;
    from: (table: string) => any;
  };
};

async function assertTenantAdmin(context: Ctx): Promise<string> {
  const { data } = await context.supabase.rpc("is_tenant_admin");
  if (!data) throw new Error("غير مسموح");
  const tenant = await context.supabase.rpc("current_tenant_id");
  if (tenant.error || !tenant.data) throw new Error("تعذر تحديد النشاط الحالي");
  return tenant.data as string;
}

export const whatsappAiStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const tenantId = await assertTenantAdmin(context as unknown as Ctx);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await (supabaseAdmin as any)
      .from("tenant_whatsapp_ai_settings")
      .select("enabled")
      .eq("tenant_id", tenantId)
      .maybeSingle();
    if (error) throw new Error("تعذر قراءة إعداد الرد التلقائي");
    return { enabled: data?.enabled === true };
  });

export const setWhatsappAiEnabled = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { enabled: boolean }) => z.object({ enabled: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    const tenantId = await assertTenantAdmin(ctx);
    const access = await getTenantPremiumAccess(ctx.supabase, tenantId);
    if (!access.allowed) throw new Error("الرد التلقائي بالذكاء الاصطناعي متاح مع الاشتراك المدفوع.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await (supabaseAdmin as any)
      .from("tenant_whatsapp_ai_settings")
      .upsert(
        { tenant_id: tenantId, enabled: data.enabled, updated_at: new Date().toISOString() },
        { onConflict: "tenant_id" },
      );
    if (error) throw new Error("تعذر حفظ إعداد الرد التلقائي");
    return { ok: true, enabled: data.enabled };
  });
