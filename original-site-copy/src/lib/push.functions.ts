import { createServerFn } from "@tanstack/react-start";
import { canSetNotificationPreference } from "./notification-preferences-policy";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { firstName, sectionDisplayName } from "./whatsapp-notify-templates";
import { ANNOUNCEMENT_WHATSAPP_DAILY_CAP, ANNOUNCEMENT_WHATSAPP_GAP_MS } from "./push-policy";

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
    // Read only the subscription bound to this authenticated user and their
    // currently resolved tenant. The server-side service client avoids stale
    // browser RLS state when the same device changes merchant accounts.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as { from: (table: string) => any };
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
    // A browser Push permission belongs to this browser origin, not to one merchant login.
    // Reassign this exact endpoint to the currently authenticated account/scope so the
    // device follows the last account opened on it.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as { from: (table: string) => any };
    const { data: existingDevice, error: existingDeviceError } = await db.from("push_subscriptions")
      .select("user_id,tenant_id,account_linked_at,p256dh,auth_secret,expiration_time,user_agent,enabled")
      .eq("endpoint", data.endpoint)
      .maybeSingle();
    if (existingDeviceError) throw new Error(existingDeviceError.message);
    const sameAccountScope = existingDevice
      && existingDevice.user_id === context.userId
      && (existingDevice.tenant_id ?? null) === tenantId;
    const sameSubscription = sameAccountScope
      && existingDevice.enabled === true
      && existingDevice.p256dh === data.keys.p256dh
      && existingDevice.auth_secret === data.keys.auth
      && existingDevice.expiration_time === (data.expirationTime ?? null)
      && existingDevice.user_agent === (data.userAgent ?? null);

    // The authenticated app syncs this endpoint on entry. Avoid a database
    // UPDATE (and retry-queue reset) when the device is already linked and
    // every persisted subscription field is unchanged.
    if (!sameSubscription) {
      const linkedAt = sameAccountScope && typeof existingDevice.account_linked_at === "string"
        ? existingDevice.account_linked_at
        : new Date().toISOString();
      const { error } = await db.from("push_subscriptions").upsert({
        user_id: context.userId,
        tenant_id: tenantId,
        endpoint: data.endpoint,
        p256dh: data.keys.p256dh,
        auth_secret: data.keys.auth,
        expiration_time: data.expirationTime ?? null,
        user_agent: data.userAgent ?? null,
        enabled: true,
        account_linked_at: linkedAt,
        updated_at: linkedAt,
      }, { onConflict: "endpoint" });
      if (error) throw new Error(error.message);
    } else {
      return { saved: true, unchanged: true };
    }

    // Re-queue recent notifications only when this endpoint was newly linked,
    // re-enabled, or its cryptographic subscription details changed. This recovers
    // announcements that were written to the in-app history while the device
    // had no usable Push subscription. Existing delivered endpoint IDs remain
    // in each payload, so other devices that already received the alert are
    // not sent a duplicate.
    const now = new Date();
    const staleClaimAt = new Date(now.getTime() - 5 * 60_000).toISOString();
    let pendingQuery = (supabaseAdmin as any).from("user_notifications")
      .update({
        push_next_attempt_at: now.toISOString(),
        push_claimed_at: null,
        push_attempt_count: 0,
      })
      .eq("recipient_user_id", context.userId)
      .eq("audience", tenantId ? "merchant" : "owner")
      .neq("category", "platform_announcement")
      .is("push_sent_at", null)
      .gt("created_at", new Date(now.getTime() - 24 * 60 * 60_000).toISOString())
      .or(`push_claimed_at.is.null,push_claimed_at.lt.${staleClaimAt}`);
    pendingQuery = tenantId ? pendingQuery.eq("tenant_id", tenantId) : pendingQuery.is("tenant_id", null);
    const { error: requeueError } = await pendingQuery;
    if (requeueError) throw new Error("تم تسجيل الجهاز لكن تعذر إعادة جدولة الإشعارات المعلقة: " + requeueError.message);

    return { saved: true };
  });

export const setPushSubscriptionEnabled = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { endpoint: string; enabled: boolean }) => z.object({ endpoint: z.string().url(), enabled: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => {
    const tenantId = await resolvePushScope(context as unknown as PushContext);
    // The authenticated middleware and resolved scope constrain this update
    // to the current user's own endpoint; never trust a client-supplied user or tenant ID.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as { from: (table: string) => any };
    let lookup = db.from("push_subscriptions").select("id")
      .eq("user_id", context.userId).eq("endpoint", data.endpoint);
    lookup = tenantId ? lookup.eq("tenant_id", tenantId) : lookup.is("tenant_id", null);
    const { data: row, error: lookupError } = await lookup.maybeSingle();
    if (lookupError) throw new Error(lookupError.message);
    if (!row) throw new Error("هذا الجهاز غير مسجل للإشعارات");
    const { error } = await db.from("push_subscriptions")
      .update({ enabled: data.enabled, updated_at: new Date().toISOString() })
      .eq("id", row.id).eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { enabled: data.enabled };
  });


/** Notify the platform owner after a public merchant application was accepted by the database. */
export const notifyOwnerOfNewApplication = createServerFn({ method: "POST" })
  .inputValidator((input: { applicationId: string }) => z.object({ applicationId: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as { from: (table: string) => any };
    const { data: application, error } = await db.from("tenant_applications")
      .select("id,business_name,status,created_at,requested_section").eq("id", data.applicationId).maybeSingle();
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
      {
        "اسم_النشاط": application.business_name,
        "القسم": sectionDisplayName(application.requested_section),
      },
    );
    return { notified: true };
  });

/**
 * Sends the merchant a WhatsApp confirmation that their join request arrived.
 * WhatsApp only: the in-app and Push notifications for this event are unchanged.
 * The public join form calls this right after the application row is saved.
 */
export const notifyMerchantOfApplicationReceived = createServerFn({ method: "POST" })
  .inputValidator((input: { applicationId: string }) => z.object({ applicationId: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as { from: (table: string) => any };
    const { data: application, error } = await db.from("tenant_applications")
      .select("id,contact_name,phone,status,created_at,requested_section").eq("id", data.applicationId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!application || application.status !== "pending") return { notified: false };
    if (!isRecentNotificationEvent(application.created_at)) return { notified: false };
    const { dispatchPlatformWhatsApp } = await import("./platform-whatsapp.server");
    const result = await dispatchPlatformWhatsApp({
      templateKey: "join_request_received",
      recipientPhone: application.phone,
      variables: {
        // Merchant-facing: the section they asked for, never their business name.
        "القسم": sectionDisplayName(application.requested_section),
        "اسم_التاجر": firstName(application.contact_name),
      },
    });
    return { notified: result.status === "sent", status: result.status };
  });

/**
 * Sends the merchant the WhatsApp message for an approved or rejected join
 * request. WhatsApp only, called by the owner console after the decision is
 * saved; the merchant's own in-app notifications are untouched.
 */
export const notifyMerchantOfApplicationDecision = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { applicationId: string; decision: "approved" | "rejected"; reason?: string }) => z.object({
    applicationId: z.string().uuid(),
    decision: z.enum(["approved", "rejected"]),
    reason: z.string().max(500).optional(),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const owner = await context.supabase.rpc("is_owner");
    if (owner.error) throw new Error(owner.error.message);
    if (owner.data !== true) throw new Error("غير مصرح");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as { from: (table: string) => any };
    const { data: application, error } = await db.from("tenant_applications")
      .select("id,business_name,contact_name,phone,status,rejection_reason,requested_section").eq("id", data.applicationId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!application) throw new Error("الطلب غير موجود");
    const { dispatchPlatformWhatsApp } = await import("./platform-whatsapp.server");
    const approved = data.decision === "approved";
    const reason = (data.reason ?? application.rejection_reason ?? "").trim();
    const result = await dispatchPlatformWhatsApp({
      templateKey: approved ? "join_approved" : "join_rejected",
      recipientPhone: application.phone,
      variables: {
        // The merchant reads the section they picked, never the business name
        // and never an internal id or slug.
        "القسم": sectionDisplayName(application.requested_section),
        "اسم_التاجر": firstName(application.contact_name),
        ...(reason ? { "السبب": reason } : {}),
      },
    });
    return { notified: result.status === "sent", status: result.status };
  });

/** Notify the platform owner when a merchant asks to add a section to their account. */
export const notifyOwnerOfSectionRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { requestId: string }) => z.object({ requestId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const tenantId = await resolvePushScope(context as unknown as PushContext);
    if (!tenantId) throw new Error("هذا الإجراء مخصص لحساب التاجر");
    const db = context.supabase as unknown as { from: (table: string) => any };
    const { data: request, error } = await db.from("tenant_section_requests")
      .select("id,source_tenant_id,requested_section,status,created_at").eq("id", data.requestId)
      .eq("source_tenant_id", tenantId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!request || request.status !== "pending" || !isRecentNotificationEvent(request.created_at)) return { notified: false };
    const { data: sourceTenant } = await db.from("tenants").select("name").eq("id", request.source_tenant_id).maybeSingle();
    const { notifyPlatformOwner } = await import("./push.server");
    await notifyPlatformOwner(
      "merchant_application",
      "طلب إضافة قسم جديد",
      "طلب أحد التجار إضافة " + sectionDisplayName(request.requested_section) + " إلى حسابه.",
      "/platform/applications",
      request.id,
      {
        // The owner reads the section being requested, never the merchant's current one.
        "اسم_النشاط": String(sourceTenant?.name ?? "").trim() || "نشاط تاجر",
        "القسم": sectionDisplayName(request.requested_section),
      },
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
      request.request_type === "upgrade" ? "طلب زيادة سعة من تاجر" : request.request_type === "early_renew" ? "طلب تجديد مبكر من تاجر" : "طلب اشتراك أو تجديد جديد",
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
      { "مكان_المشكلة": report.issue_location },
    );
    return { notified: true };
  });

/** Notify the merchant who submitted a report after its status changes. */
export const notifyMerchantOfIssueReportStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { reportId: string; status: "in_progress" | "resolved" }) => z.object({
    reportId: z.string().uuid(),
    status: z.enum(["in_progress", "resolved"]),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const owner = await context.supabase.rpc("is_owner");
    if (owner.error) throw new Error(owner.error.message);
    if (owner.data !== true) throw new Error("غير مصرح بإرسال إشعار حالة البلاغ.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as { from: (table: string) => any };
    const { data: report, error } = await db.from("merchant_issue_reports")
      .select("id,tenant_id,submitted_by,status")
      .eq("id", data.reportId)
      .maybeSingle();
    if (error) throw new Error("تعذر تحميل البلاغ لإرسال الإشعار: " + error.message);
    if (!report || report.status !== data.status) return { notified: false };

    const { createAndSendUserNotification } = await import("./push.server");
    const inReview = data.status === "in_progress";
    const result = await createAndSendUserNotification({
      recipientUserId: report.submitted_by,
      tenantId: report.tenant_id,
      audience: "merchant",
      category: "problem_report_update",
      title: inReview ? "بلاغك قيد المراجعة" : "تم حل بلاغك",
      body: inReview
        ? "بدأ فريق الدعم الفني مراجعة البلاغ الذي أرسلته."
        : "تم حل المشكلة التي أبلغت عنها. شكرًا لتنبيهنا.",
      url: "/settings",
      eventId: "issue-report-status:" + report.id + ":" + data.status,
      whatsappVariables: { "الحالة": inReview ? "قيد المراجعة" : "تم الحل" },
    });
    return { notified: true, notificationId: result.notificationId, pushSent: result.sent > 0 };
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

/** Notify the merchant that his new-section request arrived. */
export const notifyMerchantOfSectionRequestReceived = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { requestId: string }) => z.object({ requestId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const tenantId = await resolvePushScope(context as unknown as PushContext);
    if (!tenantId) throw new Error("هذا الإجراء مخصص لحساب التاجر");
    const db = context.supabase as unknown as { from: (table: string) => any };
    const { data: request, error } = await db.from("tenant_section_requests")
      .select("id,requested_section,status,created_at,source_tenant_id").eq("id", data.requestId).eq("source_tenant_id", tenantId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!request || request.status !== "pending") return { notified: false };
    if (!isRecentNotificationEvent(request.created_at)) return { notified: false };
    const { notifyMerchantTenantOwner } = await import("./push.server");
    await notifyMerchantTenantOwner(
      tenantId,
      "customer_activity",
      "وصل طلبك",
      "وصل طلب إضافة قسم " + sectionDisplayName(request.requested_section) + " للإدارة، وهنبلغك أول ما يتمت مراجعته.",
      "/subscription",
      request.id,
    );
    return { notified: true };
  });

/**
 * Repeated activity is paced: the merchant gets one WhatsApp message per window,
 * and the next message says how many events were folded into the gap. The in-app
 * history keeps every event, so nothing is lost while the WhatsApp stays quiet.
 */
const ACTIVITY_WHATSAPP_WINDOW_MS = 15 * 60_000;

async function activityWhatsAppState(db: any, tenantId: string, category: string) {
  const { data, error } = await db.from("user_notifications")
    .select("id,created_at,payload")
    .eq("tenant_id", tenantId)
    .eq("category", category)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) return { recentlySent: false, folded: 0 };
  const rows = (data ?? []) as { created_at: string; payload?: { whatsappSentAt?: string } | null }[];
  const lastSentIndex = rows.findIndex((row) => row.payload?.whatsappSentAt);
  const folded = lastSentIndex === -1 ? rows.length : lastSentIndex;
  const lastSentAt = lastSentIndex === -1
    ? null
    : rows[lastSentIndex].payload?.whatsappSentAt ?? rows[lastSentIndex].created_at;
  const recentlySent = lastSentAt ? Date.now() - new Date(lastSentAt).getTime() < ACTIVITY_WHATSAPP_WINDOW_MS : false;
  return { recentlySent, folded };
}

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
    const activity = await activityWhatsAppState(db, tenantId, "customer_activity");
    await notifyMerchantTenantOwner(
      tenantId,
      "customer_activity",
      "تمت إضافة عميل جديد",
      "تمت إضافة العميل " + customer.name + ".",
      "/customers",
      customer.id,
      activity.folded > 0 ? { "وغيرهم": "+" + activity.folded + " كمان" } : undefined,
      { skipWhatsApp: activity.recentlySent },
    );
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
    const activity = await activityWhatsAppState(db, tenantId, "line_activity");
    await notifyMerchantTenantOwner(
      tenantId,
      "line_activity",
      "تمت إضافة خط جديد",
      "تمت إضافة خط " + line.package_name + " للعميل " + (customer?.name ?? "") + ".",
      "/customers",
      line.id,
      activity.folded > 0 ? { "وغيرهم": "+" + activity.folded + " كمان" } : undefined,
      { skipWhatsApp: activity.recentlySent },
    );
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
  "problem_report", "payment_proof", "scheduled_invoice_batch", "problem_report_update", "family_discount_expiry",
]);



export const getNotificationPreferences = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const tenantId = await resolvePushScope(context as unknown as PushContext);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as { from: (table: string) => any };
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
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as { from: (table: string) => any };
    let query = db.from("notification_preferences").select("id")
      .eq("user_id", context.userId).eq("category", data.category);
    query = tenantId ? query.eq("tenant_id", tenantId) : query.is("tenant_id", null);
    const { data: existing, error: lookupError } = await query.maybeSingle();
    if (lookupError) throw new Error(lookupError.message);
    let result: { error: { message: string } | null };
    if (existing) {
      let updateQuery = db.from("notification_preferences")
        .update({ enabled: data.enabled, updated_at: new Date().toISOString() })
        .eq("id", existing.id).eq("user_id", context.userId);
      updateQuery = tenantId ? updateQuery.eq("tenant_id", tenantId) : updateQuery.is("tenant_id", null);
      result = await updateQuery;
    } else {
      result = await db.from("notification_preferences").insert({
        user_id: context.userId,
        tenant_id: tenantId,
        category: data.category,
        enabled: data.enabled,
      });
    }
    if (result.error) throw new Error(result.error.message);
    return { category: data.category, enabled: data.enabled };
  });


export const getAppNotificationsEnabled = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const tenantId = await resolvePushScope(context as unknown as PushContext);
    if (!tenantId) return true;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as { from: (table: string) => any };
    const { data, error } = await db.from("tenants").select("notifications_enabled").eq("id", tenantId).maybeSingle();
    if (error) throw new Error(error.message);
    return data?.notifications_enabled !== false;
  });

export const setAppNotificationsEnabled = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { enabled: boolean }) => z.object({ enabled: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => {
    const tenantId = await resolvePushScope(context as unknown as PushContext);
    if (!tenantId) throw new Error("هذا الإعداد متاح لحساب النشاط فقط");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as { from: (table: string) => any };
    const { error } = await db.from("tenants").update({ notifications_enabled: data.enabled }).eq("id", tenantId);
    if (error) throw new Error(error.message);
    return { enabled: data.enabled };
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


/** Tell the merchant their section request was approved, the same way an application approval does. */
export const notifyMerchantOfSectionRequestApproval = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { requestId: string }) => z.object({ requestId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const owner = await context.supabase.rpc("is_owner");
    if (owner.error) throw new Error(owner.error.message);
    if (owner.data !== true) throw new Error("غير مصرح بإرسال إشعار الموافقة");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as { from: (table: string) => any };
    const { data: request, error } = await db.from("tenant_section_requests")
      .select("id,source_tenant_id,requested_section,status").eq("id", data.requestId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!request || request.status !== "approved") return { notified: false };

    const label = request.requested_section === "we" ? "WE" : "اتصالات";
    const { notifyMerchantTenantOwner } = await import("./push.server");
    const results = await notifyMerchantTenantOwner(
      request.source_tenant_id,
      "subscription_status",
      "تمت الموافقة على إضافة قسم " + label,
      "وافقت إدارة المنصة على إضافة قسم " + label + " إلى حسابك. بدّل القسم من أعلى الصفحة لبدء العمل عليه.",
      "/dashboard",
      "section-request-approved:" + request.id,
    );
    return { notified: results.some((result: { sent?: number }) => (result.sent ?? 0) > 0) };
  });

/** Save an owner announcement and enqueue immediate Push delivery for active merchants. */
/**
 * Per-campaign WhatsApp progress for an announcement the owner just sent.
 * Counts come from the send log rows tagged with the campaign id, so a message
 * that failed is visible instead of silently missing.
 */
export const getPlatformAnnouncementWhatsAppProgress = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { announcementId: string }) => z.object({
    announcementId: z.string().uuid(),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const owner = await context.supabase.rpc("is_owner");
    if (owner.error) throw new Error(owner.error.message);
    if (owner.data !== true) throw new Error("هذه العملية متاحة لمالك المنصة فقط.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as { from: (table: string) => any };
    const [{ count: total, error: totalError }, { data: sends, error: sendsError }] = await Promise.all([
      db.from("user_notifications").select("id", { count: "exact", head: true })
        .eq("category", "platform_announcement")
        .eq("audience", "merchant")
        .contains("payload", { announcementId: data.announcementId }),
      db.from("platform_whatsapp_sends").select("status")
        .eq("announcement_id", data.announcementId),
    ]);
    if (totalError) throw new Error("تعذر حساب عدد مستلمي الإعلان: " + totalError.message);
    if (sendsError) throw new Error("تعذر قراءة سجل إرسال الإعلان: " + sendsError.message);
    const rows = (sends ?? []) as Array<{ status: string }>;
    const sent = rows.filter((row) => row.status === "sent").length;
    const failed = rows.filter((row) => row.status === "failed").length;
    const skipped = rows.filter((row) => row.status === "skipped").length;
    const recipients = total ?? 0;
    return {
      recipients,
      sent,
      failed,
      skipped,
      remaining: Math.max(0, recipients - sent - failed - skipped),
      dailyCap: ANNOUNCEMENT_WHATSAPP_DAILY_CAP,
      gapSeconds: Math.round(ANNOUNCEMENT_WHATSAPP_GAP_MS / 1000),
    };
  });

export const sendPlatformAnnouncement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { title: string; body: string; requestId: string }) =>
    z.object({
      title: z.string().trim().min(3).max(160),
      body: z.string().trim().min(5).max(3000),
      requestId: z.string().uuid(),
    }).parse(input))
  .handler(async ({ data, context }) => {
    const owner = await context.supabase.rpc("is_owner");
    if (owner.error) throw new Error(owner.error.message);
    if (owner.data !== true) throw new Error("هذه العملية متاحة لمالك المنصة فقط.");

    const db = context.supabase as unknown as {
      rpc: (name: string, args: { p_title: string; p_body: string; p_request_id: string }) => PromiseLike<{
        data: unknown;
        error: { message: string } | null;
      }>;
    };
    const { data: result, error } = await db.rpc("send_platform_announcement", {
      p_title: data.title,
      p_body: data.body,
      p_request_id: data.requestId,
    });
    if (error) throw new Error(error.message);
    const row = (Array.isArray(result) ? result[0] : result) as {
      announcement_id?: string;
      recipient_count?: number;
      created?: boolean;
    } | null;
    if (!row?.announcement_id || typeof row.recipient_count !== "number" || typeof row.created !== "boolean") {
      throw new Error("لم يرجع الخادم نتيجة إرسال صالحة. حدّث الصفحة وتحقق من سجل الإعلانات.");
    }

    // A replay returns the committed campaign and must not fan out a second queue batch.
    // The scheduled retry worker remains the recovery path for any first-attempt enqueue failure.
    let queuedRecipients = 0;
    try {
      if (!row.created) {
        return {
          announcementId: row.announcement_id,
          recipientCount: row.recipient_count,
          created: false,
          pushAcceptedDevices: 0,
          pushPendingRecipients: 0,
          pushSkippedRecipients: 0,
          pushFailedRecipients: 0,
        };
      }
      const [{ getPlatformAnnouncementPushQueue }, { supabaseAdmin }] = await Promise.all([
        import("./push-queue-runtime.server"),
        import("@/integrations/supabase/client.server"),
      ]);
      const queue = getPlatformAnnouncementPushQueue();
      if (queue) {
        const adminDb = supabaseAdmin as unknown as { from: (table: string) => any };
        const pageSize = 500;
        for (let offset = 0; ; offset += pageSize) {
          const { data: notifications, error: notificationError } = await adminDb.from("user_notifications")
            .select("id")
            .eq("category", "platform_announcement")
            .eq("audience", "merchant")
            .contains("payload", { announcementId: row.announcement_id })
            .order("created_at", { ascending: true })
            .range(offset, offset + pageSize - 1);
          if (notificationError) throw new Error("announcement notification lookup failed");
          const ids = (notifications ?? []).map((notification: { id: string }) => notification.id);
          for (let batchOffset = 0; batchOffset < ids.length; batchOffset += 100) {
            const batch = ids.slice(batchOffset, batchOffset + 100);
            await queue.sendBatch(batch.map((notificationId: string) => ({ body: { notificationId } })));
            queuedRecipients += batch.length;
          }
          if (!notifications || notifications.length < pageSize) break;
        }
      }
    } catch (queueError) {
      const errorName = queueError instanceof Error ? queueError.name : "UnknownError";
      console.warn("[Platform announcement Push queue] enqueue failed; scheduled recovery remains active", { errorName });
    }
    return {
      announcementId: row.announcement_id,
      recipientCount: row.recipient_count,
      created: true,
      pushAcceptedDevices: 0,
      // Queue acceptance is not provider delivery; all recipients remain pending until the consumer records delivery.
      pushPendingRecipients: row.recipient_count,
      pushSkippedRecipients: 0,
      pushFailedRecipients: 0,
    };
  });
