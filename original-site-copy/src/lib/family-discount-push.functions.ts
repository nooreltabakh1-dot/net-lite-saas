import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
async function getDb() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as { from: (table: string) => any };
}
const endpointAllowed = (value: string) => {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && !url.username && !url.password
      && (!url.port || url.port === "443")
      && (host === "fcm.googleapis.com" || host === "updates.push.services.mozilla.com"
        || host === "web.push.apple.com" || host.endsWith(".notify.windows.com"));
  } catch { return false; }
};

async function hashToken(token: string) {
  const bytes = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function currentTenant(context: { supabase: { rpc: (name: "current_tenant_id") => PromiseLike<{ data: string | null; error: { message: string } | null }> } }) {
  const result = await context.supabase.rpc("current_tenant_id");
  if (result.error || !result.data) throw new Error("تعذر تحديد النشاط الحالي");
  return result.data;
}

export const createFamilyDiscountPushLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { customerId: string; groupNumber: string }) =>
    z.object({ customerId: z.string().uuid(), groupNumber: z.string().min(1).max(100) }).parse(input))
  .handler(async ({ data, context }) => {
    const db = await getDb();
    const tenantId = await currentTenant(context as any);
    const [{ data: setting, error: settingError }, { data: group, error: groupError }, { data: customer, error: customerError }] = await Promise.all([
      db.from("tenant_settings").select("family_discount_push_enabled,business_name").eq("tenant_id", tenantId).maybeSingle(),
      db.from("family_groups").select("group_number,expiry_date,name").eq("tenant_id", tenantId).eq("group_number", data.groupNumber).maybeSingle(),
      db.from("customers").select("id,name,status").eq("tenant_id", tenantId).eq("id", data.customerId).maybeSingle(),
    ]);
    if (settingError || groupError || customerError) throw new Error("تعذر التحقق من بيانات رابط التفعيل");
    if (!setting?.family_discount_push_enabled) throw new Error("فعّل تذكير انتهاء الخصم من إعدادات الإشعارات أولًا");
    if (!group?.expiry_date || !customer || customer.status === "archived") throw new Error("العميل أو الخط غير متاح للتفعيل");
    const { data: activeLine, error: lineError } = await db.from("subscriptions").select("id")
      .eq("tenant_id", tenantId).eq("customer_id", customer.id).eq("family_number", group.group_number).eq("status", "active").limit(1).maybeSingle();
    if (lineError || !activeLine) throw new Error("العميل ليس لديه خط عائلة نشط في هذه المجموعة");

    const random = crypto.getRandomValues(new Uint8Array(32));
    const token = Array.from(random, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const expiry = new Date(group.expiry_date + "T23:59:59.000Z");
    expiry.setUTCDate(expiry.getUTCDate() + 30);
    const { error: revokeError } = await db.from("family_discount_push_tokens")
      .update({ revoked_at: new Date().toISOString() }).eq("tenant_id", tenantId).eq("customer_id", customer.id)
      .eq("group_number", group.group_number).is("revoked_at", null);
    if (revokeError) throw new Error("تعذر تحديث رابط التفعيل السابق");
    const { error: insertError } = await db.from("family_discount_push_tokens").insert({
      tenant_id: tenantId, customer_id: customer.id, group_number: group.group_number,
      token_hash: await hashToken(token), expires_at: expiry.toISOString(), created_by: context.userId,
    });
    if (insertError) throw new Error("تعذر إنشاء رابط التفعيل");
    return { token, customerName: customer.name, groupName: group.name || group.group_number, businessName: setting.business_name || "نشاطك", expiryDate: group.expiry_date };
  });

export const getFamilyDiscountPushActivationInfo = createServerFn({ method: "GET" })
  .inputValidator((input: { token: string }) => z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }).parse(input))
  .handler(async ({ data }) => {
    const db = await getDb();
    const tokenHash = await hashToken(data.token);
    const { data: token, error } = await db.from("family_discount_push_tokens")
      .select("tenant_id,customer_id,group_number,expires_at,revoked_at")
      .eq("token_hash", tokenHash).maybeSingle();
    if (error || !token || token.revoked_at || new Date(token.expires_at).getTime() <= Date.now()) {
      throw new Error("رابط التفعيل غير صالح أو انتهت صلاحيته");
    }
    const [{ data: settings }, { data: customer }, { data: group }] = await Promise.all([
      db.from("tenant_settings").select("family_discount_push_enabled,business_name").eq("tenant_id", token.tenant_id).maybeSingle(),
      db.from("customers").select("name,status").eq("tenant_id", token.tenant_id).eq("id", token.customer_id).maybeSingle(),
      db.from("family_groups").select("name,expiry_date,group_number").eq("tenant_id", token.tenant_id).eq("group_number", token.group_number).maybeSingle(),
    ]);
    if (!settings?.family_discount_push_enabled || !customer || customer.status === "archived" || !group?.expiry_date) {
      throw new Error("التذكير غير متاح حاليًا لهذا الخط");
    }
    return { businessName: settings.business_name || "نشاطك", customerName: customer.name, groupName: group.name || group.group_number, expiryDate: group.expiry_date };
  });

export const saveFamilyDiscountPushSubscription = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; endpoint: string; keys: { p256dh: string; auth: string } }) =>
    z.object({
      token: z.string().regex(/^[a-f0-9]{64}$/),
      endpoint: z.string().url().refine(endpointAllowed),
      keys: z.object({ p256dh: z.string().min(40).max(200), auth: z.string().min(16).max(100) }),
    }).parse(input))
  .handler(async ({ data }) => {
    const db = await getDb();
    const tokenHash = await hashToken(data.token);
    const { data: token, error } = await db.from("family_discount_push_tokens")
      .select("tenant_id,customer_id,group_number,expires_at,revoked_at")
      .eq("token_hash", tokenHash).maybeSingle();
    if (error || !token || token.revoked_at || new Date(token.expires_at).getTime() <= Date.now()) {
      throw new Error("رابط التفعيل غير صالح أو انتهت صلاحيته");
    }
    const { data: settings } = await db.from("tenant_settings").select("family_discount_push_enabled").eq("tenant_id", token.tenant_id).maybeSingle();
    const { data: group } = await db.from("family_groups").select("expiry_date").eq("tenant_id", token.tenant_id).eq("group_number", token.group_number).maybeSingle();
    const { data: customer } = await db.from("customers").select("status").eq("tenant_id", token.tenant_id).eq("id", token.customer_id).maybeSingle();
    if (!settings?.family_discount_push_enabled || !group?.expiry_date || !customer || customer.status === "archived") {
      throw new Error("التذكير غير متاح حاليًا لهذا الخط");
    }
    const { data: activeLine } = await db.from("subscriptions").select("id").eq("tenant_id", token.tenant_id)
      .eq("customer_id", token.customer_id).eq("family_number", token.group_number).eq("status", "active").limit(1).maybeSingle();
    if (!activeLine) throw new Error("الخط لم يعد نشطًا");
    const { error: saveError } = await db.from("family_discount_push_subscriptions").upsert({
      tenant_id: token.tenant_id, customer_id: token.customer_id, group_number: token.group_number,
      endpoint: data.endpoint, p256dh: data.keys.p256dh, auth_secret: data.keys.auth, enabled: true, updated_at: new Date().toISOString(),
    }, { onConflict: "tenant_id,customer_id,group_number,endpoint" });
    if (saveError) throw new Error("تعذر حفظ تفعيل الإشعارات");
    return { success: true };
  });
