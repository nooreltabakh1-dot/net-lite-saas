import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { createAndSendUserNotification } from "@/lib/push.server";
import { isMerchantOnline } from "@/lib/tenant-presence";
import {
  resolveSectionTargets,
  sectionBrandForSlug,
  type MerchantSectionBrand,
  type SectionActionScope,
} from "@/lib/section-switcher";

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

function getAccountDisplayName(user: any): string | null {
  const metadata = user?.user_metadata ?? {};
  const value = [metadata.contact_name, metadata.full_name, metadata.name, user?.email?.split("@")[0]]
    .find((item) => typeof item === "string" && item.trim().length > 0);
  return typeof value === "string" ? value.trim() : null;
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
      businessPhone: settings?.business_phone?.trim() || null,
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
    const db = supabaseAdmin as any;
    const [{ data: settings, error: settingsError }, { data: memberships, error: membershipError }] = await Promise.all([
      db.from("tenant_settings").select("tenant_id,business_name").in("tenant_id", data.tenantIds),
      db.from("tenant_memberships").select("tenant_id,user_id").in("tenant_id", data.tenantIds).eq("role", "owner"),
    ]);
    if (settingsError || membershipError) {
      throw new Error("تعذر تحميل أسماء الأنشطة وحسابات التجار.");
    }

    const ownerByTenant = new Map<string, string>();
    for (const membership of memberships ?? []) {
      if (!ownerByTenant.has(membership.tenant_id)) ownerByTenant.set(membership.tenant_id, membership.user_id);
    }
    const ownerIds = [...new Set(ownerByTenant.values())];
    const users: Array<readonly [string, any]> = [];
    for (let offset = 0; offset < ownerIds.length; offset += 10) {
      const batch = await Promise.all(ownerIds.slice(offset, offset + 10).map(async (userId) => {
        const { data, error } = await db.auth.admin.getUserById(userId);
        if (error) throw new Error("تعذر تحميل اسم أحد حسابات التجار.");
        return [userId, data?.user ?? null] as const;
      }));
      users.push(...batch);
    }
    const userById = new Map(users);
    const settingsByTenant = new Map((settings ?? []).map((row: any) => [row.tenant_id, row]));
    return data.tenantIds.map((tenantId) => {
      const setting: any = settingsByTenant.get(tenantId);
      const ownerUserId = ownerByTenant.get(tenantId) ?? null;
      const user = ownerUserId ? userById.get(ownerUserId) : null;
      return {
        tenant_id: tenantId,
        business_name: setting?.business_name ?? null,
        owner_user_id: ownerUserId,
        account_name: getAccountDisplayName(user),
        account_email: user?.email ?? null,
      };
    });
  });

export const getPlatformMerchantAccountActivities = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { tenantId: string }) => z.object({ tenantId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await requirePlatformOwner(context);
    const db = supabaseAdmin as any;
    const [{ data: selectedTenant, error: tenantError }, { data: selectedMembership, error: membershipError }] = await Promise.all([
      db.from("tenants").select("id,name,slug,status,created_at").eq("id", data.tenantId).maybeSingle(),
      db.from("tenant_memberships").select("user_id").eq("tenant_id", data.tenantId).eq("role", "owner").limit(1).maybeSingle(),
    ]);
    if (tenantError || membershipError) throw new Error("تعذر تحديد حساب التاجر والأنشطة التابعة له.");
    if (!selectedTenant) throw new Error("النشاط المطلوب غير موجود.");

    const { data: ownerTenantId, error: ownerTenantError } = await db.rpc("platform_owner_tenant_id");
    const { data: releaseSettings, error: releaseError } = await db.from("platform_release_settings")
      .select("test_tenant_id").eq("id", true).maybeSingle();
    if (ownerTenantError || releaseError) throw new Error("تعذر التحقق من الحسابات المستثناة.");

    const ownerUserId = selectedMembership?.user_id ?? null;
    let tenantIds = [selectedTenant.id];
    let accountName: string | null = selectedTenant.name;
    let email: string | null = null;

    if (ownerUserId) {
      const [{ data: memberships, error: membershipsError }, { data: authResult, error: authError }] = await Promise.all([
        db.from("tenant_memberships").select("tenant_id").eq("user_id", ownerUserId).eq("role", "owner"),
        db.auth.admin.getUserById(ownerUserId),
      ]);
      if (membershipsError || authError) throw new Error("تعذر تحميل أنشطة حساب التاجر.");
      tenantIds = [...new Set([selectedTenant.id, ...(memberships ?? []).map((row: any) => row.tenant_id)])];
      email = authResult?.user?.email ?? null;
      accountName = getAccountDisplayName(authResult?.user) ?? accountName;
    }

    tenantIds = tenantIds.filter((id) => id !== ownerTenantId && id !== releaseSettings?.test_tenant_id);
    const [
      { data: tenants, error: tenantsError },
      { data: settings, error: settingsError },
      { data: subscriptions, error: subscriptionsError },
      { data: billingSettings, error: billingSettingsError },
    ] = await Promise.all([
      db.from("tenants").select("id,name,slug,status,created_at").in("id", tenantIds).order("created_at", { ascending: true }),
      db.from("tenant_settings").select("tenant_id,business_name").in("tenant_id", tenantIds),
      db.from("platform_subscriptions")
        .select("tenant_id,status,starts_at,ends_at,trial_started_at,trial_ends_at,customer_limit,created_at")
        .in("tenant_id", tenantIds).order("created_at", { ascending: false }),
      db.from("platform_billing_settings").select("free_mode").eq("id", true).maybeSingle(),
    ]);
    if (tenantsError || settingsError || subscriptionsError || billingSettingsError) {
      throw new Error("تعذر تحميل بطاقات أنشطة التاجر وبيانات اشتراكاتها.");
    }
    const businessNameByTenant = new Map((settings ?? []).map((row: any) => [row.tenant_id, row.business_name]));
    const subscriptionByTenant = new Map<string, any>();
    for (const subscription of subscriptions ?? []) {
      if (!subscriptionByTenant.has(subscription.tenant_id)) subscriptionByTenant.set(subscription.tenant_id, subscription);
    }
    const { data: customerCountRows, error: customerCountError } = await ((context as OwnerContext).supabase as any)
      .rpc("platform_tenant_customer_counts");
    if (customerCountError) throw new Error("تعذر تحميل عدد عملاء أحد الأنشطة.");
    const customerCountByTenant = new Map<string, number>(
      (customerCountRows ?? []).map((row: any) => [row.tenant_id as string, Number(row.customer_count ?? 0)]),
    );
    const activities = (tenants ?? []).map((tenant: any) => ({
      tenantId: tenant.id,
      businessName: businessNameByTenant.get(tenant.id) || tenant.name,
      status: tenant.status,
      createdAt: tenant.created_at,
      subscription: subscriptionByTenant.get(tenant.id) ?? null,
      customerCount: customerCountByTenant.get(tenant.id) ?? 0,
      platformFreeMode: billingSettings?.free_mode === true,
    }));
    return {
      ownerUserId,
      accountName,
      email,
      activities: activities.length ? activities : [{
        tenantId: selectedTenant.id,
        businessName: selectedTenant.name,
        status: selectedTenant.status,
        createdAt: selectedTenant.created_at,
        subscription: null,
        customerCount: 0,
        platformFreeMode: billingSettings?.free_mode === true,
      }],
    };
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
    return {
      presence,
      whatsappConnectionStatus: whatsappSession?.connection_status ?? null,
      subscription,
      subscriptionHistory,
      subscriptionRecordCount: subscriptionRecordCount ?? subscriptionHistory.length,
      customerCount: customerCount ?? 0,
      requests: requests ?? [],
      issues: issues ?? [],
      notifications: notifications ?? [],
      businessName: settings?.business_name ?? tenant.name,
      businessPhone: settings?.business_phone?.trim() || null,
      ownerUserId,
    };
  });


/** Change a merchant tenant's access state from the platform-owner console. */
export const setPlatformMerchantStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { tenantId: string; status: "active" | "suspended"; reason?: string }) => z.object({
    tenantId: z.string().uuid(),
    status: z.enum(["active", "suspended"]),
    reason: z.string().trim().max(1000).optional(),
  }).parse(input))
  .handler(async ({ data, context }) => {
    await requirePlatformOwner(context);
    const { tenant } = await getEligibleMerchant(data.tenantId);
    if (tenant.status === data.status) return { tenantId: tenant.id, status: tenant.status };

    const db = supabaseAdmin as any;
    const { data: updated, error: updateError } = await db.from("tenants")
      .update({
        status: data.status,
        suspension_reason: data.status === "suspended" ? (data.reason?.trim() || null) : null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", tenant.id)
      .select("id,status")
      .maybeSingle();
    if (updateError || !updated) {
      throw new Error("تعذر تغيير حالة نشاط التاجر" + (updateError?.message ? ": " + updateError.message : "."));
    }

    return { tenantId: updated.id, status: updated.status };
  });

export type PlatformMerchantSection = {
  tenantId: string;
  businessName: string;
  brand: MerchantSectionBrand;
  slug: string;
  status: string;
  createdAt: string;
  businessPhone: string | null;
  customerCount: number;
  lastSeenAt: string | null;
  currentPath: string | null;
  online: boolean;
  /** True only when the section has never reported presence at all. */
  neverConnected: boolean;
  /** connection_status of the account-owned WhatsApp connection assigned to this section. */
  whatsappStatus: string | null;
  /** Latest platform_subscriptions row for this section, for the one-line summary under the bar. */
  subscription: { status: string; ends_at: string | null; trial_ends_at: string | null } | null;
  /** Platform-wide free mode, so the summary reads the same way the detail card does. */
  platformFreeMode: boolean;
};

/**
 * One merchant account and every section (activity) it owns. Every read stays
 * behind the server-side platform-owner check, and the platform owner's own
 * activity and the release test tenant are never part of a merchant's sections.
 */
async function resolveMerchantAccountSections(tenantId: string, ownerClient: any) {
  const db = supabaseAdmin as any;
  const [{ data: selectedTenant, error: tenantError }, { data: selectedMembership, error: membershipError }] = await Promise.all([
    db.from("tenants").select("id,name,slug,status,created_at").eq("id", tenantId).maybeSingle(),
    db.from("tenant_memberships").select("user_id").eq("tenant_id", tenantId).eq("role", "owner").limit(1).maybeSingle(),
  ]);
  if (tenantError || membershipError) throw new Error("تعذر تحديد حساب التاجر وأقسامه.");
  if (!selectedTenant) throw new Error("النشاط المطلوب غير موجود.");

  const [{ data: ownerTenantId, error: ownerTenantError }, { data: releaseSettings, error: releaseError }] = await Promise.all([
    db.rpc("platform_owner_tenant_id"),
    db.from("platform_release_settings").select("test_tenant_id").eq("id", true).maybeSingle(),
  ]);
  if (ownerTenantError || releaseError) throw new Error("تعذر التحقق من الحسابات المستثناة.");

  const ownerUserId = (selectedMembership?.user_id as string | undefined) ?? null;
  let tenantIds = [selectedTenant.id];
  let accountName: string | null = selectedTenant.name;
  let email: string | null = null;

  if (ownerUserId) {
    const [{ data: memberships, error: membershipsError }, { data: authResult, error: authError }] = await Promise.all([
      db.from("tenant_memberships").select("tenant_id").eq("user_id", ownerUserId).eq("role", "owner"),
      db.auth.admin.getUserById(ownerUserId),
    ]);
    if (membershipsError || authError) throw new Error("تعذر تحميل أقسام حساب التاجر.");
    tenantIds = [...new Set([selectedTenant.id, ...(memberships ?? []).map((row: any) => row.tenant_id as string)])];
    email = authResult?.user?.email ?? null;
    accountName = getAccountDisplayName(authResult?.user) ?? accountName;
  }

  tenantIds = tenantIds.filter((id) => id !== ownerTenantId && id !== releaseSettings?.test_tenant_id);

  const [
    { data: tenants, error: tenantsError },
    { data: settings, error: settingsError },
    { data: presence, error: presenceError },
    { data: customerCountRows, error: customerCountError },
    { data: whatsappSessions, error: whatsappError },
    { data: subscriptions, error: subscriptionsError },
    { data: billingSettings, error: billingSettingsError },
  ] = await Promise.all([
    db.from("tenants").select("id,name,slug,status,created_at").in("id", tenantIds).order("created_at", { ascending: true }),
    db.from("tenant_settings").select("tenant_id,business_name,business_phone").in("tenant_id", tenantIds),
    db.from("platform_tenant_presence").select("tenant_id,last_seen_at,current_path").in("tenant_id", tenantIds),
    ownerClient.rpc("platform_tenant_customer_counts"),
    db.from("tenant_whatsapp_connection_assignments")
      .select("tenant_id,connection_id,account_owner_id")
      .in("tenant_id", tenantIds),
    db.from("platform_subscriptions")
      .select("tenant_id,status,ends_at,trial_ends_at,created_at")
      .in("tenant_id", tenantIds).order("created_at", { ascending: false }),
    db.from("platform_billing_settings").select("free_mode").eq("id", true).maybeSingle(),
  ]);
  if (tenantsError || settingsError || presenceError || customerCountError || whatsappError || subscriptionsError || billingSettingsError) {
    throw new Error("تعذر تحميل أقسام التاجر وحالة اتصالها.");
  }

  const settingsByTenant = new Map((settings ?? []).map((row: any) => [row.tenant_id, row]));
  const presenceByTenant = new Map((presence ?? []).map((row: any) => [row.tenant_id, row]));
  // The merchant's own settings resolve WhatsApp through the account-owned
  // connection assigned to the section, not through the legacy per-tenant
  // session row. Mirror that path exactly.
  const whatsappAssignmentByTenant = new Map<string, any>();
  for (const assignment of whatsappSessions ?? []) {
    if (ownerUserId && assignment.account_owner_id && assignment.account_owner_id !== ownerUserId) continue;
    if (!whatsappAssignmentByTenant.has(assignment.tenant_id)) whatsappAssignmentByTenant.set(assignment.tenant_id, assignment);
  }
  const connectionIds = [...new Set([...whatsappAssignmentByTenant.values()].map((row: any) => row.connection_id).filter(Boolean))];
  const whatsappConnectionStatusById = new Map<string, string>();
  if (connectionIds.length) {
    const { data: connections, error: connectionsError } = await db
      .from("account_whatsapp_connections").select("id,connection_status").in("id", connectionIds);
    if (connectionsError) throw new Error("تعذر تحميل حالة اتصال واتساب للأقسام.");
    for (const connection of connections ?? []) {
      whatsappConnectionStatusById.set(connection.id as string, connection.connection_status as string);
    }
  }
  const subscriptionByTenant = new Map<string, any>();
  for (const subscription of subscriptions ?? []) {
    if (!subscriptionByTenant.has(subscription.tenant_id)) subscriptionByTenant.set(subscription.tenant_id, subscription);
  }
  const platformFreeMode = billingSettings?.free_mode === true;
  const customerCountByTenant = new Map<string, number>(
    ((customerCountRows as any[]) ?? []).map((row: any) => [row.tenant_id as string, Number(row.customer_count ?? 0)]),
  );

  const sections: PlatformMerchantSection[] = (tenants ?? []).map((tenant: any) => {
    const setting: any = settingsByTenant.get(tenant.id);
    const presenceRow: any = presenceByTenant.get(tenant.id);
    const lastSeenAt: string | null = presenceRow?.last_seen_at ?? null;
    return {
      tenantId: tenant.id,
      businessName: setting?.business_name || tenant.name,
      brand: sectionBrandForSlug(tenant.slug),
      slug: tenant.slug,
      status: tenant.status,
      createdAt: tenant.created_at,
      businessPhone: setting?.business_phone?.trim() || null,
      customerCount: customerCountByTenant.get(tenant.id) ?? 0,
      lastSeenAt,
      currentPath: presenceRow?.current_path ?? null,
      online: isMerchantOnline(tenant.status, lastSeenAt),
      neverConnected: !presenceRow,
      whatsappStatus: (() => {
        const assignment: any = whatsappAssignmentByTenant.get(tenant.id);
        if (!assignment?.connection_id) return null;
        return whatsappConnectionStatusById.get(assignment.connection_id) ?? null;
      })(),
      subscription: (() => {
        const row: any = subscriptionByTenant.get(tenant.id);
        return row ? { status: row.status as string, ends_at: row.ends_at ?? null, trial_ends_at: row.trial_ends_at ?? null } : null;
      })(),
      platformFreeMode,
    };
  });

  return { ownerUserId, accountName, email, sections };
}

export const getPlatformMerchantSections = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { tenantId: string }) => z.object({ tenantId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await requirePlatformOwner(context);
    const { ownerUserId, accountName, email, sections } = await resolveMerchantAccountSections(data.tenantId, (context as any).supabase);
    return {
      merchant: {
        ownerUserId,
        accountName: accountName ?? "حساب التاجر",
        email,
        sectionCount: sections.length,
        createdAt: sections[0]?.createdAt ?? null,
        lastSeenAt: sections
          .map((section) => section.lastSeenAt)
          .filter((value): value is string => !!value)
          .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] ?? null,
        online: sections.some((section) => section.online),
      },
      sections,
    };
  });

/** Suspend or resume one section of a merchant, or every section of that merchant. */
export const setPlatformMerchantSectionsStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { tenantId: string; scope: SectionActionScope; status: "active" | "suspended"; reason?: string }) => z.object({
    tenantId: z.string().uuid(),
    scope: z.enum(["both", "single"]),
    status: z.enum(["active", "suspended"]),
    reason: z.string().trim().max(1000).optional(),
  }).parse(input))
  .handler(async ({ data, context }) => {
    await requirePlatformOwner(context);
    const { sections } = await resolveMerchantAccountSections(data.tenantId, (context as any).supabase);
    const targets = resolveSectionTargets(data.scope, sections, data.tenantId);
    if (!targets.length) throw new Error("تعذر تحديد القسم المطلوب.");

    const db = supabaseAdmin as any;
    const { data: updated, error } = await db.from("tenants")
      .update({
        status: data.status,
        suspension_reason: data.status === "suspended" ? (data.reason?.trim() || null) : null,
        updated_at: new Date().toISOString(),
      })
      .in("id", targets)
      .select("id,status");
    if (error || !updated) {
      throw new Error("تعذر تغيير حالة أقسام التاجر" + (error?.message ? ": " + error.message : "."));
    }
    return {
      scope: data.scope,
      status: data.status,
      updated: (updated as { id: string; status: string }[]).map((row) => ({ tenantId: row.id, status: row.status })),
    };
  });

/**
 * Server-verified list of exactly what a delete will remove, so the owner's
 * confirmation names the same sections the server will act on.
 */
export const preparePlatformMerchantSectionDeletion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { tenantId: string; scope: SectionActionScope }) => z.object({
    tenantId: z.string().uuid(),
    scope: z.enum(["both", "single"]),
  }).parse(input))
  .handler(async ({ data, context }) => {
    await requirePlatformOwner(context);
    const { sections } = await resolveMerchantAccountSections(data.tenantId, (context as any).supabase);
    const targets = resolveSectionTargets(data.scope, sections, data.tenantId);
    if (!targets.length) throw new Error("تعذر تحديد القسم المطلوب حذفه.");
    const selected = sections.filter((section) => targets.includes(section.tenantId));
    return {
      scope: data.scope,
      targets: selected.map((section) => ({
        tenantId: section.tenantId,
        businessName: section.businessName,
        brand: section.brand,
        customerCount: section.customerCount,
      })),
      // The login identity only goes away with the merchant's last section.
      removesLogin: selected.length === sections.length,
      remainingSections: sections.length - selected.length,
    };
  });

/**
 * Delete the sections the owner chose, one at a time, on the server.
 *
 * Each section is deleted by the same resumable edge function the console has
 * always used; this action only sequences them. A section whose Storage cleanup
 * is still running is retried in place before the next section starts, because
 * the database refuses a second open deletion job for the same account.
 */
export const deletePlatformMerchantSections = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { tenantId: string; scope: SectionActionScope; reason?: string }) => z.object({
    tenantId: z.string().uuid(),
    scope: z.enum(["both", "single"]),
    reason: z.string().trim().max(1000).optional(),
  }).parse(input))
  .handler(async ({ data, context }) => {
    await requirePlatformOwner(context);
    const { sections } = await resolveMerchantAccountSections(data.tenantId, (context as any).supabase);
    const targets = resolveSectionTargets(data.scope, sections, data.tenantId);
    if (!targets.length) throw new Error("تعذر تحديد القسم المطلوب حذفه.");

    const supabaseUrl = process.env["SUPABASE_URL"];
    const publishableKey = process.env["SUPABASE_PUBLISHABLE_KEY"];
    const authorization = getRequest()?.headers.get("authorization") ?? "";
    if (!supabaseUrl || !publishableKey || !authorization) {
      throw new Error("تعذر تجهيز طلب الحذف من الخادم.");
    }

    const callDeletion = async (targetTenantId: string) => {
      const response = await fetch(`${supabaseUrl}/functions/v1/delete-tenant-account`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: authorization,
          apikey: publishableKey,
          Origin: "https://net.lite1.workers.dev",
        },
        body: JSON.stringify({ confirmation: "DELETE", targetTenantId, reason: data.reason?.trim() ?? "" }),
      });
      let payload: any = null;
      try { payload = await response.json(); } catch { payload = null; }
      return { ok: response.ok, status: response.status, payload };
    };

    const results: Array<{ tenantId: string; state: "deleted" | "pending" | "failed"; message?: string }> = [];
    for (const targetTenantId of targets) {
      let lastMessage: string | undefined;
      let state: "deleted" | "pending" | "failed" = "failed";
      // A section can need more than one pass while its Storage cleanup runs;
      // finish it before the next section starts.
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const outcome = await callDeletion(targetTenantId);
        if (outcome.ok && outcome.payload?.success) { state = "deleted"; lastMessage = undefined; break; }
        if (outcome.status === 202 && outcome.payload?.pending) {
          state = "pending";
          lastMessage = outcome.payload?.message ?? undefined;
          continue;
        }
        state = "failed";
        lastMessage = outcome.payload?.error ?? (outcome.ok ? undefined : `تعذر حذف القسم (${outcome.status}).`);
        break;
      }
      results.push({ tenantId: targetTenantId, state, message: lastMessage });
      if (state !== "deleted") break;
    }

    return {
      scope: data.scope,
      results,
      deleted: results.filter((item) => item.state === "deleted").map((item) => item.tenantId),
      pending: results.filter((item) => item.state === "pending").map((item) => item.tenantId),
      failed: results.find((item) => item.state === "failed") ?? null,
    };
  });
