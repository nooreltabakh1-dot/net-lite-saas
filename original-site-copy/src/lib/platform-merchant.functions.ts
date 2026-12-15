import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { createAndSendUserNotification } from "@/lib/push.server";

type OwnerContext = {
  supabase: { rpc: (name: "is_owner") => PromiseLike<{ data: boolean | null; error: { message: string } | null }> };
  userId: string;
};

async function requirePlatformOwner(context: unknown) {
  const ctx = context as OwnerContext;
  const { data, error } = await ctx.supabase.rpc("is_owner");
  if (error) throw new Error("تعذر التحقق من صلاحيات مالك المنصة.");
  if (data !== true) throw new Error("غير مصرح بهذا الإجراء.");
  return ctx.userId;
}

async function getEligibleMerchant(tenantId: string) {
  const db = supabaseAdmin as any;
  const [{ data: tenant, error: tenantError }, { data: membership, error: membershipError }] = await Promise.all([
    db.from("tenants").select("id,name,slug,status,created_at,updated_at").eq("id", tenantId).maybeSingle(),
    db.from("tenant_memberships").select("user_id,role,status").eq("tenant_id", tenantId).eq("role", "owner").eq("status", "active").maybeSingle(),
  ]);
  if (tenantError || membershipError) throw new Error("تعذر تحميل بيانات التاجر.");
  if (!tenant || !membership) throw new Error("التاجر أو حساب مالكه غير موجود.");
  const { data: ownerTenantId, error: ownerError } = await db.rpc("platform_owner_tenant_id");
  if (ownerError) throw new Error("تعذر التحقق من حساب مالك المنصة.");
  const { data: releaseSettings, error: settingsError } = await db.from("platform_release_settings").select("test_tenant_id").eq("id", true).maybeSingle();
  if (settingsError) throw new Error("تعذر التحقق من حساب الاختبار.");
  if (tenant.id === ownerTenantId || tenant.id === releaseSettings?.test_tenant_id) {
    throw new Error("لا يمكن تنفيذ هذا الإجراء على حساب المالك أو الحساب التجريبي.");
  }
  return { tenant, ownerUserId: membership.user_id as string };
}

async function getEligibleMerchantForRead(tenantId: string) {
  const db = supabaseAdmin as any;
  const [{ data: tenant, error: tenantError }, { data: membership, error: membershipError }] = await Promise.all([
    db.from("tenants").select("id,name,slug,status,created_at,updated_at").eq("id", tenantId).maybeSingle(),
    db.from("tenant_memberships").select("user_id,role,status").eq("tenant_id", tenantId).eq("role", "owner").eq("status", "active").maybeSingle(),
  ]);
  if (tenantError || membershipError) throw new Error("تعذر تحميل بيانات التاجر.");
  if (!tenant) throw new Error("التاجر غير موجود.");
  const { data: ownerTenantId, error: ownerError } = await db.rpc("platform_owner_tenant_id");
  if (ownerError) throw new Error("تعذر التحقق من حساب مالك المنصة.");
  const { data: releaseSettings, error: settingsError } = await db.from("platform_release_settings").select("test_tenant_id").eq("id", true).maybeSingle();
  if (settingsError) throw new Error("تعذر التحقق من حساب الاختبار.");
  if (tenant.id === ownerTenantId || tenant.id === releaseSettings?.test_tenant_id) {
    throw new Error("هذا الحساب مستثنى من ملفات التجار.");
  }
  // Reading the tenant profile must not depend on an active owner membership.
  // Some legacy tenants remain visible in the directory while membership data is incomplete.
  return { tenant, ownerUserId: (membership?.user_id as string | undefined) ?? null };
}

export const getPlatformMerchantAccountInfo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { tenantId: string }) => z.object({ tenantId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await requirePlatformOwner(context);
    const { tenant, ownerUserId } = await getEligibleMerchant(data.tenantId);
    const { data: authUser, error: authError } = await (supabaseAdmin as any).auth.admin.getUserById(ownerUserId);
    if (authError) throw new Error("تعذر تحميل بريد التاجر الإلكتروني.");
    const { data: settings, error: settingsError } = await (supabaseAdmin as any).from("tenant_settings")
      .select("business_name,business_phone").eq("tenant_id", data.tenantId).maybeSingle();
    if (settingsError) throw new Error("تعذر تحميل بيانات النشاط.");
    return {
      tenantId: tenant.id,
      ownerUserId,
      email: authUser?.user?.email ?? null,
      businessName: settings?.business_name ?? tenant.name,
      businessPhone: settings?.business_phone?.trim() || application?.phone?.trim() || null,
    };
  });

export const sendPlatformMerchantMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { tenantId: string; message: string }) => z.object({
    tenantId: z.string().uuid(),
    message: z.string().trim().min(3).max(500),
  }).parse(input))
  .handler(async ({ data, context }) => {
    await requirePlatformOwner(context);
    const { tenant, ownerUserId } = await getEligibleMerchant(data.tenantId);
    const result = await createAndSendUserNotification({
      recipientUserId: ownerUserId,
      tenantId: tenant.id,
      audience: "merchant",
      category: "platform_announcement",
      title: "رسالة خاصة من إدارة المنصة",
      body: data.message.trim(),
      url: "/settings",
      eventId: "owner-message:" + crypto.randomUUID(),
    });
    return { notificationId: result.notificationId, pushAccepted: result.sent, pending: "pending" in result };
  });

export const getPlatformMerchantDirectoryNames = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { tenantIds: string[] }) => z.object({
    tenantIds: z.array(z.string().uuid()).max(5000),
  }).parse(input))
  .handler(async ({ data, context }) => {
    await requirePlatformOwner(context);
    if (!data.tenantIds.length) return [];
    const { data: rows, error } = await (supabaseAdmin as any).from("tenant_settings")
      .select("tenant_id,business_name").in("tenant_id", data.tenantIds);
    if (error) throw new Error("تعذر تحميل أسماء الأنشطة التجارية.");
    return rows ?? [];
  });

export const getPlatformMerchantDetails = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { tenantId: string }) => z.object({ tenantId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await requirePlatformOwner(context);
    const { tenant, ownerUserId } = await getEligibleMerchantForRead(data.tenantId);
    let email: string | null = null;
    if (ownerUserId) {
      const { data: authUser, error: authError } = await (supabaseAdmin as any).auth.admin.getUserById(ownerUserId);
      if (authError) throw new Error("تعذر تحميل بريد التاجر الإلكتروني.");
      email = authUser?.user?.email ?? null;
    }
    return {
      tenant,
      accountInfo: {
        tenantId: tenant.id,
        ownerUserId,
        email,
      },
    };
  });

/**
 * Operational data is loaded separately so the merchant identity can render
 * independently. Every read remains behind the server-side platform-owner check.
 */
export const getPlatformMerchantOperationalDetails = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { tenantId: string }) => z.object({ tenantId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await requirePlatformOwner(context);
    const db = supabaseAdmin as any;
    const { tenant, ownerUserId } = await getEligibleMerchantForRead(data.tenantId);

    const { data: ownerAuth, error: ownerAuthError } = ownerUserId
      ? await db.auth.admin.getUserById(ownerUserId)
      : { data: null, error: null };
    if (ownerAuthError) throw new Error("تعذر تحميل بيانات اتصال التاجر.");
    const ownerEmail = ownerAuth?.user?.email ?? null;

    const [
      { data: presence, error: presenceError },
      { data: whatsappSession, error: whatsappSessionError },
      { data: subscriptions, count: subscriptionRecordCount, error: subscriptionError },
      { count: customerCount, error: customersError },
      { data: requests, error: requestsError },
      { data: memberships, error: membershipsError },
      { data: settings, error: settingsError },
      { data: application, error: applicationError },
      { data: issues, error: issuesError },
      { data: notifications, error: notificationsError },
    ] = await Promise.all([
      db.from("platform_tenant_presence").select("last_seen_at,current_path").eq("tenant_id", data.tenantId).maybeSingle(),
      db.from("tenant_whatsapp_sessions").select("connection_status").eq("tenant_id", data.tenantId).maybeSingle(),
      db.from("platform_subscriptions").select("*", { count: "exact" }).eq("tenant_id", data.tenantId).order("created_at", { ascending: false }).limit(50),
      db.from("customers").select("id", { count: "exact", head: true }).eq("tenant_id", data.tenantId).neq("status", "archived"),
      db.from("platform_subscription_requests").select("id,request_type,requested_customer_limit,amount,status,created_at,reviewed_at,admin_note,merchant_note,payment_method_name_snapshot").eq("tenant_id", data.tenantId).order("created_at", { ascending: false }).limit(50),
      db.from("tenant_memberships").select("id").eq("tenant_id", data.tenantId),
      db.from("tenant_settings").select("business_name,business_phone").eq("tenant_id", data.tenantId).maybeSingle(),
      ownerEmail
        ? db.from("tenant_applications").select("phone").ilike("email", ownerEmail).eq("status", "approved").order("reviewed_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      db.from("merchant_issue_reports").select("id,issue_description,issue_location,status,created_at").eq("tenant_id", data.tenantId).order("created_at", { ascending: false }).limit(50),
      ownerUserId
        ? db.from("user_notifications").select("id,category,title,body,read_at,created_at").eq("tenant_id", data.tenantId).eq("recipient_user_id", ownerUserId).order("created_at", { ascending: false }).limit(50)
        : Promise.resolve({ data: [], error: null }),
    ]);

    for (const error of [presenceError, whatsappSessionError, subscriptionError, customersError, requestsError, membershipsError, settingsError, applicationError, issuesError, notificationsError]) {
      if (error) throw new Error("تعذر تحميل بيانات نشاط التاجر: " + error.message);
    }

    const subscriptionHistory = subscriptions ?? [];
    const subscription = subscriptionHistory[0] ?? null;
    const relatedEntityIds = [
      data.tenantId,
      ...subscriptionHistory.map((row: any) => row.id),
      ...(requests ?? []).map((row: any) => row.id),
      ...(memberships ?? []).map((row: any) => row.id),
    ].filter(Boolean);
    const { data: audit, error: auditError } = await db.from("platform_audit_log")
      .select("id,action,entity_table,entity_id,old_status,new_status,created_at")
      .in("entity_id", relatedEntityIds).order("created_at", { ascending: false }).limit(100);
    if (auditError) throw new Error("تعذر تحميل سجل إجراءات التاجر: " + auditError.message);

    return {
      presence,
      whatsappConnectionStatus: whatsappSession?.connection_status ?? null,
      subscription,
      subscriptionHistory,
      subscriptionRecordCount: subscriptionRecordCount ?? subscriptionHistory.length,
      customerCount: customerCount ?? 0,
      requests: requests ?? [],
      audit: audit ?? [],
      issues: issues ?? [],
      notifications: notifications ?? [],
      businessName: settings?.business_name ?? tenant.name,
      businessPhone: settings?.business_phone?.trim() || application?.phone?.trim() || null,
      ownerUserId,
    };
  });


/** Change a merchant tenant's access state from the platform-owner console. */
export const setPlatformMerchantStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { tenantId: string; status: "active" | "suspended" }) => z.object({
    tenantId: z.string().uuid(),
    status: z.enum(["active", "suspended"]),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const actorUserId = await requirePlatformOwner(context);
    const { tenant } = await getEligibleMerchant(data.tenantId);
    if (tenant.status === data.status) return { tenantId: tenant.id, status: tenant.status };

    const db = supabaseAdmin as any;
    const { data: updated, error: updateError } = await db.from("tenants")
      .update({ status: data.status, updated_at: new Date().toISOString() })
      .eq("id", tenant.id)
      .select("id,status")
      .maybeSingle();
    if (updateError || !updated) {
      throw new Error("تعذر تغيير حالة نشاط التاجر" + (updateError?.message ? ": " + updateError.message : "."));
    }

    const { error: auditError } = await db.from("platform_audit_log").insert({
      actor_user_id: actorUserId,
      action: "UPDATE",
      entity_table: "tenants",
      entity_id: tenant.id,
      old_status: tenant.status,
      new_status: data.status,
    });
    if (auditError) {
      throw new Error("تم تغيير حالة النشاط، لكن تعذر حفظ سجل الإجراء الإداري: " + auditError.message);
    }
    return { tenantId: updated.id, status: updated.status };
  });
