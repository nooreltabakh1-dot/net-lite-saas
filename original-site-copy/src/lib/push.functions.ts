import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const subscriptionSchema = z.object({
  endpoint: z.string().url().refine((value) => value.startsWith("https://"), "Invalid push endpoint"),
  expirationTime: z.number().int().nonnegative().nullable().optional(),
  keys: z.object({
    p256dh: z.string().min(40).max(200),
    auth: z.string().min(16).max(100),
  }),
  userAgent: z.string().max(500).optional(),
});

type PushContext = {
  supabase: {
    rpc: (name: "is_owner" | "current_tenant_id") => PromiseLike<{ data: boolean | string | null; error: { message: string } | null }>;
  };
  userId: string;
};

async function resolvePushScope(context: PushContext): Promise<string | null> {
  const owner = await context.supabase.rpc("is_owner");
  if (owner.error) throw new Error(owner.error.message);
  if (owner.data === true) return null;

  const tenant = await context.supabase.rpc("current_tenant_id");
  if (tenant.error) throw new Error(tenant.error.message);
  if (typeof tenant.data !== "string" || !tenant.data) {
    throw new Error("لا يوجد نشاط نشط مرتبط بهذا الحساب");
  }
  return tenant.data;
}

/** The VAPID public key is public client configuration; the private key is never returned. */
export const getPushPublicKey = createServerFn({ method: "GET" }).handler(async () => {
  return process.env["VAPID_PUBLIC_KEY"] ?? "";
});

/** Return whether this browser endpoint is enabled for the signed-in account. */
export const getPushSubscriptionState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { endpoint: string }) => z.object({ endpoint: z.string().url() }).parse(input))
  .handler(async ({ data, context }) => {
    const tenantId = await resolvePushScope(context as unknown as PushContext);
    const db = context.supabase as unknown as { from: (table: string) => any };
    let query = db.from("push_subscriptions").select("id,enabled")
      .eq("user_id", context.userId).eq("endpoint", data.endpoint);
    query = tenantId ? query.eq("tenant_id", tenantId) : query.is("tenant_id", null);
    const { data: row, error } = await query.maybeSingle();
    if (error) throw new Error(error.message);
    return { registered: !!row, enabled: row?.enabled === true };
  });

/** Save the current browser subscription under the authenticated account and tenant scope. */
export const savePushSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: z.input<typeof subscriptionSchema>) => subscriptionSchema.parse(input))
  .handler(async ({ data, context }) => {
    const tenantId = await resolvePushScope(context as unknown as PushContext);
    const db = context.supabase as unknown as { from: (table: string) => any };
    const { error } = await db.from("push_subscriptions").upsert({
      user_id: context.userId,
      tenant_id: tenantId,
      endpoint: data.endpoint,
      p256dh: data.keys.p256dh,
      auth_secret: data.keys.auth,
      expiration_time: data.expirationTime ?? null,
      user_agent: data.userAgent ?? null,
      enabled: true,
      updated_at: new Date().toISOString(),
    }, { onConflict: "endpoint" });
    if (error) throw new Error(error.message);
    return { saved: true };
  });

/** Explicitly enable or pause this device. Logout never changes this record. */
export const setPushSubscriptionEnabled = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { endpoint: string; enabled: boolean }) =>
    z.object({ endpoint: z.string().url(), enabled: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => {
    const tenantId = await resolvePushScope(context as unknown as PushContext);
    const db = context.supabase as unknown as { from: (table: string) => any };
    let query = db.from("push_subscriptions").update({
      enabled: data.enabled,
      updated_at: new Date().toISOString(),
    }).eq("user_id", context.userId).eq("endpoint", data.endpoint);
    query = tenantId ? query.eq("tenant_id", tenantId) : query.is("tenant_id", null);
    const { data: row, error } = await query.select("id").maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("هذا الجهاز غير مسجل للإشعارات");
    return { enabled: data.enabled };
  });
