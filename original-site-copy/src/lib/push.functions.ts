import { createServerFn } from "@tanstack/react-start";
import { canSetNotificationPreference } from "./notification-preferences-policy";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const allowedPushHost = (value: string) => {
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || (parsed.port && parsed.port !== "443")) return false;
    return host === "fcm.googleapis.com"
      || host === "updates.push.services.mozilla.com"
      || host === "web.push.apple.com"
      || host.endsWith(".notify.windows.com");
  } catch {
    return false;
  }
};

const subscriptionSchema = z.object({
  endpoint: z.string().url().refine(allowedPushHost, "Unsupported push endpoint"),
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

function isRecentNotificationEvent(createdAt: string): boolean {
  const age = Date.now() - new Date(createdAt).getTime();
  return Number.isFinite(age) && age >= 0 && age <= 10 * 60_000;
}

async function resolvePushScope(context: PushContext): Promise<string | null> {
  const owner = await context.supabase.rpc("is_owner");
  if (owner.error) throw new Error(owner.error.message);
  if (owner.data === true) return null;
  const tenant = await context.supabase.rpc("current_tenant_id");
  if (tenant.error) throw new Error(tenant.error.message);
  if (typeof tenant.data !== "string" || !tenant.data) throw new Error("لا يوجد نشاط نشط مرتبط بهذا الحساب");
  return tenant.data;
}

export const getPushPublicKey = createServerFn({ method: "GET" }).handler(async () => {
  const publicKey = process.env["VAPID_PUBLIC_KEY"] ?? "";
  const privateKey = process.env["VAPID_PRIVATE_KEY"] ?? "";
  const subject = process.env["VAPID_SUBJECT"] ?? "";
  const validSubject = subject.startsWith("mailto:") || subject.startsWith("https://");
  if (!validSubject || !/^[A-Za-z0-9_-]{80,100}$/.test(publicKey) || !/^[A-Za-z0-9_-]{40,50}$/.test(privateKey)) return "";
  return publicKey;
});

export const getPushSubscriptionState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { endpoint: string }) => z.object({ endpoint: z.string().url() }).parse(input))
  .handler(async ({ data, context }) => {
    const tenantId = await resolvePushScope(context as unknown as PushContext);
    const db = context.supabase as unknown as { from: (table: string) => any };
    let query = db.from("push_subscriptions").select("id,enabled").eq("user_id", context.userId).eq("endpoint", data.endpoint);
    query = tenantId ? query.eq("tenant_id", tenantId) : query.is("tenant_id", null);
    const { data: row, error } = await query.maybeSingle();
    if (error) throw new Error(error.message);
    return { registered: !!row, enabled: row?.enabled === true };
  });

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
    if (error?.code === "23505") {
      throw new Error("هذا الجهاز مرتبط بحساب آخر. سجّل الدخول للحساب السابق وأوقف إشعاراته أولًا.");
    }
    if (error) throw new Error(error.message);
    return { saved: true };
  });

export const setPushSubscriptionEnabled = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { endpoint: string; enabled: boolean }) => z.object({ endpoint: z.string().url(), enabled: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => {
    const tenantId = await resolvePushScope(context as unknown as PushContext);
    const db = context.supabase as unknown as { from: (table: string) => any };
    let query = db.from("push_subscriptions").update({ enabled: data.enabled, updated_at: new Date().toISOString() })
      .eq("user_id", context.userId).eq("endpoint", data.endpoint);
    query = tenantId ? query.eq("tenant_id", tenantId) : query.is("tenant_id", null);
    const { data: row, error } = await query.select("id").maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("هذا الجهاز غير مسجل للإشعارات");
    return { enabled: data.enabled };
  });


/** Notify the platform owner after a public merchant application was accepted by the database. */
export const notifyOwnerOfNewApplication = createServerFn({ method: "POST" })
  .inputValidator((input: { applicationId: string }) => z.object({ applicationId: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as { from: (table: string) => any };
    const { data: application, error } = await db.from("tenant_applications")
      .select("id,business_name,status,created_at").eq("id", data.applicationId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!application || application.status !== "pending") return { notified: false };
    if (!isRecentNotificationEvent(application.created_at)) return { notified: false };
    const { notifyPlatformOwner } = await import("./push.server");
    await notifyPlatformOwner(
      "merchant_application",
      "طلب انضمام تاجر جديد",
      "وصل طلب انضمام جديد من نشاط " + application.business_name + ".",
      "/platform/applications",
      application.id,
    );
    return { notified: true };
  });

/** Notify the platform owner when an authenticated merchant submits a payment/subscription request. */
export const notifyOwnerOfSubscriptionRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { requestId: string }) => z.object({ requestId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const tenantId = await resolvePushScope(context as unknown as PushContext);
    if (!tenantId) throw new Error("هذا الإجراء مخصص لحساب التاجر");
    const db = context.supabase as unknown as { from: (table: string) => any };
    const { data: request, error } = await db.from("platform_subscription_requests")
      .select("id,request_type,status,requested_customer_limit,proof_path,created_at").eq("id", data.requestId)
      .eq("tenant_id", tenantId).eq("requested_by", context.userId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!request || request.status !== "pending" || !isRecentNotificationEvent(request.created_at)) return { notified: false };
    const { notifyPlatformOwner } = await import("./push.server");
    await notifyPlatformOwner(
      request.request_type === "upgrade" ? "capacity_request" : "subscription_request",
      request.request_type === "upgrade" ? "طلب زيادة سعة من تاجر" : "طلب اشتراك أو تجديد جديد",
      "لديك طلب جديد من أحد التجار. الحد المطلوب: " + request.requested_customer_limit + " عميل.",
      "/platform/subscriptions",
      request.id,
    );
    if (request.proof_path) {
      await notifyPlatformOwner(
        "payment_proof",
        "إثبات دفع جديد",
        "تم إرفاق إثبات تحويل مع طلب اشتراك أو تجديد جديد.",
        "/platform/subscriptions",
        request.id + ":proof",
      );
    }
    return { notified: true };
  });

/** Notify the platform owner when a merchant submits a problem report. */
export const notifyOwnerOfIssueReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { reportId: string }) => z.object({ reportId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const tenantId = await resolvePushScope(context as unknown as PushContext);
    if (!tenantId) throw new Error("هذا الإجراء مخصص لحساب التاجر");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as { from: (table: string) => any };
    const { data: report, error } = await db.from("merchant_issue_reports")
      .select("id,tenant_id,issue_location,status,submitted_by,created_at").eq("id", data.reportId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (report && (report.tenant_id !== tenantId || report.submitted_by !== context.userId)) {
      throw new Error("غير مصرح بقراءة هذا البلاغ");
    }
    if (!report || report.status !== "open" || !isRecentNotificationEvent(report.created_at)) return { notified: false };
    const { notifyPlatformOwner } = await import("./push.server");
    await notifyPlatformOwner(
      "problem_report",
      "بلاغ مشكلة جديد من تاجر",
      "وصل بلاغ جديد من قسم: " + report.issue_location + ".",
      "/platform",
      report.id,
    );
    return { notified: true };
  });

/** Notify the merchant account owner after a new invoice has been created. */
export const notifyMerchantOfInvoiceCreated = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { invoiceId: string }) => z.object({ invoiceId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const tenantId = await resolvePushScope(context as unknown as PushContext);
    if (!tenantId) throw new Error("هذا الإجراء مخصص لحساب التاجر");
    const db = context.supabase as unknown as { from: (table: string) => any };
    const { data: invoice, error } = await db.from("invoices")
      .select("id,amount,due_date,customer_id,created_at").eq("id", data.invoiceId).eq("tenant_id", tenantId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!invoice || !isRecentNotificationEvent(invoice.created_at)) return { notified: false };
    const { data: customer, error: customerError } = await db.from("customers")
      .select("name").eq("id", invoice.customer_id).eq("tenant_id", tenantId).maybeSingle();
    if (customerError) throw new Error(customerError.message);
    const { notifyMerchantTenantOwner } = await import("./push.server");
    await notifyMerchantTenantOwner(
      tenantId,
      "invoice_created",
      "تم إصدار فاتورة جديدة",
      "تم إصدار فاتورة للعميل " + (customer?.name ?? "") + " بقيمة " + invoice.amount + " جنيه.",
      "/invoices",
      invoice.id,
    );
    return { notified: true };
  });

/** Notify the merchant account owner when a customer is added. */
export const notifyMerchantOfCustomerCreated = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { customerId: string }) => z.object({ customerId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const tenantId = await resolvePushScope(context as unknown as PushContext);
    if (!tenantId) throw new Error("هذا الإجراء مخصص لحساب التاجر");
    const db = context.supabase as unknown as { from: (table: string) => any };
    const { data: customer, error } = await db.from("customers").select("id,name,created_at").eq("id", data.customerId).eq("tenant_id", tenantId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!customer || !isRecentNotificationEvent(customer.created_at)) return { notified: false };
    const { notifyMerchantTenantOwner } = await import("./push.server");
    await notifyMerchantTenantOwner(tenantId, "customer_activity", "تمت إضافة عميل جديد", "تمت إضافة العميل " + customer.name + ".", "/customers", customer.id);
    return { notified: true };
  });

/** Notify the merchant account owner when a new line is added to a customer. */
export const notifyMerchantOfLineCreated = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { lineId: string }) => z.object({ lineId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const tenantId = await resolvePushScope(context as unknown as PushContext);
    if (!tenantId) throw new Error("هذا الإجراء مخصص لحساب التاجر");
    const db = context.supabase as unknown as { from: (table: string) => any };
    const { data: line, error } = await db.from("subscriptions").select("id,package_name,customer_id,created_at").eq("id", data.lineId).eq("tenant_id", tenantId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!line || !isRecentNotificationEvent(line.created_at)) return { notified: false };
    const { data: customer, error: customerError } = await db.from("customers").select("name").eq("id", line.customer_id).eq("tenant_id", tenantId).maybeSingle();
    if (customerError) throw new Error(customerError.message);
    const { notifyMerchantTenantOwner } = await import("./push.server");
    await notifyMerchantTenantOwner(tenantId, "line_activity", "تمت إضافة خط جديد", "تمت إضافة خط " + line.package_name + " للعميل " + (customer?.name ?? "") + ".", "/customers", line.id);
    return { notified: true };
  });

/** Notify a merchant after the platform owner approves or rejects its request. */
export const notifyMerchantOfSubscriptionDecision = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { requestId: string }) => z.object({ requestId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const owner = await context.supabase.rpc("is_owner");
    if (owner.error) throw new Error(owner.error.message);
    if (owner.data !== true) throw new Error("غير مصرح");
    const db = context.supabase as unknown as { from: (table: string) => any };
    const { data: request, error } = await db.from("platform_subscription_requests")
      .select("id,tenant_id,request_type,status,admin_note").eq("id", data.requestId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!request || !["approved", "rejected"].includes(request.status)) return { notified: false };
    const approved = request.status === "approved";
    const { notifyMerchantTenantOwner } = await import("./push.server");
    await notifyMerchantTenantOwner(
      request.tenant_id,
      "subscription_status",
      approved ? "تمت الموافقة على طلب الاشتراك" : "تم رفض طلب الاشتراك",
      approved ? "تمت الموافقة على طلبك وتحديث اشتراك نشاطك." : (request.admin_note || "تم رفض طلب الاشتراك من إدارة المنصة."),
      "/subscription",
      request.id,
    );
    return { notified: true };
  });


const notificationCategorySchema = z.enum([
  "invoice_created", "subscription_status", "subscription_reminder",
  "customer_activity", "line_activity", "whatsapp_status",
  "merchant_application", "subscription_request", "capacity_request",
  "problem_report", "payment_proof", "scheduled_invoice_batch",
]);



export const getNotificationPreferences = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const tenantId = await resolvePushScope(context as unknown as PushContext);
    const db = context.supabase as unknown as { from: (table: string) => any };
    let query = db.from("notification_preferences").select("category,enabled").eq("user_id", context.userId);
    query = tenantId ? query.eq("tenant_id", tenantId) : query.is("tenant_id", null);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return Object.fromEntries((data ?? []).map((row: { category: string; enabled: boolean }) => [row.category, row.enabled])) as Record<string, boolean>;
  });

export const setNotificationPreference = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { category: z.infer<typeof notificationCategorySchema>; enabled: boolean }) =>
    z.object({ category: notificationCategorySchema, enabled: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => {
    const tenantId = await resolvePushScope(context as unknown as PushContext);
    if (!canSetNotificationPreference(tenantId, data.category)) {
      throw new Error("نوع الإشعار غير متاح لهذا الحساب");
    }
    const db = context.supabase as unknown as { from: (table: string) => any };
    let query = db.from("notification_preferences").select("id")
      .eq("user_id", context.userId).eq("category", data.category);
    query = tenantId ? query.eq("tenant_id", tenantId) : query.is("tenant_id", null);
    const { data: existing, error: lookupError } = await query.maybeSingle();
    if (lookupError) throw new Error(lookupError.message);
    const result = existing
      ? await db.from("notification_preferences").update({ enabled: data.enabled, updated_at: new Date().toISOString() }).eq("id", existing.id)
      : await db.from("notification_preferences").insert({
          user_id: context.userId,
          tenant_id: tenantId,
          category: data.category,
          enabled: data.enabled,
        });
    if (result.error) throw new Error(result.error.message);
    return { category: data.category, enabled: data.enabled };
  });


export const sendPushTestNotification = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { endpoint: string }) => z.object({ endpoint: z.string().url() }).parse(input))
  .handler(async ({ data, context }) => {
    const tenantId = await resolvePushScope(context as unknown as PushContext);
    const { sendPushTestToUser } = await import("./push.server");
    return sendPushTestToUser(context.userId, tenantId, data.endpoint);
  });


/** Send the first-approval push to a device registered before the merchant had an account. */
export const notifyMerchantOfApplicationApproval = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { applicationId: string; tenantId: string; userId: string }) =>
    z.object({
      applicationId: z.string().uuid(),
      tenantId: z.string().uuid(),
      userId: z.string().uuid(),
    }).parse(input))
  .handler(async ({ data, context }) => {
    const owner = await context.supabase.rpc("is_owner");
    if (owner.error) throw new Error(owner.error.message);
    if (owner.data !== true) throw new Error("غير مصرح بإرسال إشعار الموافقة");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as { from: (table: string) => any };
    const { data: application, error: applicationError } = await db.from("tenant_applications")
      .select("id,status").eq("id", data.applicationId).maybeSingle();
    if (applicationError) throw new Error(applicationError.message);
    if (!application || application.status !== "approved") return { notified: false };

    const { data: membership, error: membershipError } = await db.from("tenant_memberships")
      .select("user_id").eq("tenant_id", data.tenantId).eq("user_id", data.userId)
      .eq("role", "owner").eq("status", "active").maybeSingle();
    if (membershipError) throw new Error(membershipError.message);
    if (!membership) throw new Error("حساب التاجر غير مرتبط بمساحة النشاط المعتمدة");

    const { notifyMerchantTenantOwner } = await import("./push.server");
    const results = await notifyMerchantTenantOwner(
      data.tenantId,
      "merchant_application",
      "تم قبول طلب انضمامك إلى Net Lite",
      "وافقت إدارة المنصة على طلبك. افتح بريدك الإلكتروني لتفعيل حسابك وبدء استخدام الموقع.",
      "/auth",
      "merchant-application-approved:" + data.applicationId,
    );
    return { notified: results.some((result: { sent?: number }) => (result.sent ?? 0) > 0) };
  });


/** Send an in-app announcement to active merchant owners; this intentionally does not send Push or WhatsApp. */
export const sendPlatformAnnouncement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { title: string; body: string }) =>
    z.object({
      title: z.string().trim().min(3).max(160),
      body: z.string().trim().min(5).max(3000),
    }).parse(input))
  .handler(async ({ data, context }) => {
    const owner = await context.supabase.rpc("is_owner");
    if (owner.error) throw new Error(owner.error.message);
    if (owner.data !== true) throw new Error("هذه العملية متاحة لمالك المنصة فقط.");

    const db = context.supabase as unknown as {
      rpc: (name: string, args: { p_title: string; p_body: string }) => PromiseLike<{
        data: unknown;
        error: { message: string } | null;
      }>;
    };
    const { data: result, error } = await db.rpc("send_platform_announcement", {
      p_title: data.title,
      p_body: data.body,
    });
    if (error) throw new Error(error.message);
    const row = (Array.isArray(result) ? result[0] : result) as {
      announcement_id?: string;
      recipient_count?: number;
    } | null;
    if (!row?.announcement_id || typeof row.recipient_count !== "number") {
      throw new Error("لم يرجع الخادم نتيجة إرسال صالحة. حدّث الصفحة وتحقق من سجل الإعلانات.");
    }
    // The SQL RPC has already created the in-app notification rows atomically.
    // Reuse those exact rows for Push so the inbox is not duplicated and retries
    // can resume delivery per device.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const adminDb = supabaseAdmin as unknown as { from: (table: string) => any };
    const { data: notifications, error: notificationsError } = await adminDb
      .from("user_notifications")
      .select("id,recipient_user_id,tenant_id,audience,category,title,body")
      .eq("audience", "merchant")
      .eq("category", "platform_announcement")
      .contains("payload", { announcementId: row.announcement_id });
    if (notificationsError) {
      throw new Error("تم حفظ الإعلان داخل سجل التجار، لكن تعذر تجهيز إشعارات الموبايل: " + notificationsError.message);
    }

    // Make every campaign row eligible for the existing retry worker before
    // attempting immediate delivery. A transient server error must not strand
    // an in-app announcement without a later Push attempt.
    if (notifications?.length) {
      const { error: scheduleError } = await adminDb.from("user_notifications")
        .update({ push_next_attempt_at: new Date().toISOString() })
        .in("id", notifications.map((notification: { id: string }) => notification.id))
        .is("push_sent_at", null);
      if (scheduleError) {
        throw new Error("تم حفظ الإعلان داخل سجل التجار، لكن تعذر جدولة إشعارات الموبايل: " + scheduleError.message);
      }
    }

    const { createAndSendUserNotification } = await import("./push.server");
    let pushAcceptedDevices = 0;
    let pushPendingRecipients = 0;
    let pushSkippedRecipients = 0;
    let pushFailedRecipients = 0;

    // Bound concurrent provider requests for campaigns with many merchants.
    const recipientRows = notifications ?? [];
    for (let offset = 0; offset < recipientRows.length; offset += 5) {
      const batch = recipientRows.slice(offset, offset + 5);
      const deliveries = await Promise.allSettled(batch.map((notification: {
        id: string;
        recipient_user_id: string;
        tenant_id: string;
        audience: "merchant";
        category: "platform_announcement";
        title: string;
        body: string;
      }) => createAndSendUserNotification({
        notificationId: notification.id,
        recipientUserId: notification.recipient_user_id,
        tenantId: notification.tenant_id,
        audience: notification.audience,
        category: notification.category,
        title: notification.title,
        body: notification.body,
        url: "/",
      })));

      for (const delivery of deliveries) {
        if (delivery.status === "rejected") {
          pushFailedRecipients += 1;
          console.error("[Platform announcement Push] delivery failed", delivery.reason);
          continue;
        }
        pushAcceptedDevices += delivery.value.sent;
        if (("pending" in delivery.value && delivery.value.pending) || ("skipped" in delivery.value && delivery.value.skipped === "vapid_not_configured")) {
          pushPendingRecipients += 1;
        } else if (delivery.value.sent === 0) {
          pushSkippedRecipients += 1;
        }
      }
    }

    return {
      announcementId: row.announcement_id,
      recipientCount: row.recipient_count,
      pushAcceptedDevices,
      pushPendingRecipients,
      pushSkippedRecipients,
      pushFailedRecipients,
    };
  });
