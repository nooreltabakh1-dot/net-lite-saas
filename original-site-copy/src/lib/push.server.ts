import {
  buildPushPayload,
  type PushSubscription,
  type VapidKeys,
} from "@block65/webcrypto-web-push";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export type NotificationCategory =
  | "invoice_created"
  | "subscription_status"
  | "subscription_reminder"
  | "customer_activity"
  | "line_activity"
  | "whatsapp_status"
  | "merchant_application"
  | "subscription_request"
  | "capacity_request"
  | "problem_report"
  | "payment_proof";

type NotificationInput = {
  recipientUserId: string;
  tenantId: string | null;
  audience: "merchant" | "owner";
  category: NotificationCategory;
  title: string;
  body: string;
  url?: string;
};

function vapidConfig(): VapidKeys | null {
  const subject = process.env["VAPID_SUBJECT"];
  const publicKey = process.env["VAPID_PUBLIC_KEY"];
  const privateKey = process.env["VAPID_PRIVATE_KEY"];
  if (!subject || !publicKey || !privateKey) return null;
  return { subject, publicKey, privateKey };
}

function safeNotificationUrl(value: string | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/";
  return value.slice(0, 500);
}

/**
 * Persist an in-app notification, then deliver it to every enabled device.
 * Call only from trusted server-side business operations, never from browser code.
 */
export async function createAndSendUserNotification(input: NotificationInput) {
  const db = supabaseAdmin as unknown as { from: (table: string) => any };
  const { data: saved, error: insertError } = await db.from("user_notifications")
    .insert({
      recipient_user_id: input.recipientUserId,
      tenant_id: input.tenantId,
      audience: input.audience,
      category: input.category,
      title: input.title.slice(0, 160),
      body: input.body.slice(0, 500),
      payload: { url: safeNotificationUrl(input.url) },
    })
    .select("id")
    .single();

  if (insertError) throw new Error(`تعذر حفظ الإشعار: ${insertError.message}`);

  const vapid = vapidConfig();
  if (!vapid) return { notificationId: saved.id as string, sent: 0, skipped: "vapid_not_configured" };

  let preferenceQuery = db.from("notification_preferences").select("enabled")
    .eq("user_id", input.recipientUserId).eq("category", input.category);
  preferenceQuery = input.tenantId
    ? preferenceQuery.eq("tenant_id", input.tenantId)
    : preferenceQuery.is("tenant_id", null);
  const { data: preference, error: preferenceError } = await preferenceQuery.maybeSingle();
  if (preferenceError) throw new Error(`تعذر قراءة تفضيلات الإشعارات: ${preferenceError.message}`);
  if (preference?.enabled === false) {
    return { notificationId: saved.id as string, sent: 0, skipped: "category_disabled" };
  }

  let subscriptionsQuery = db.from("push_subscriptions")
    .select("id,endpoint,p256dh,auth_secret,expiration_time")
    .eq("user_id", input.recipientUserId)
    .eq("enabled", true);
  subscriptionsQuery = input.tenantId
    ? subscriptionsQuery.eq("tenant_id", input.tenantId)
    : subscriptionsQuery.is("tenant_id", null);
  const { data: subscriptions, error: subscriptionsError } = await subscriptionsQuery;
  if (subscriptionsError) throw new Error(`تعذر تحميل أجهزة الإشعارات: ${subscriptionsError.message}`);

  let sent = 0;
  for (const row of subscriptions ?? []) {
    if (typeof row.endpoint !== "string" || !row.endpoint.startsWith("https://")) continue;
    const subscription: PushSubscription = {
      endpoint: row.endpoint,
      expirationTime: typeof row.expiration_time === "number" ? row.expiration_time : null,
      keys: { p256dh: row.p256dh, auth: row.auth_secret },
    };

    try {
      const request = await buildPushPayload({
        data: JSON.stringify({
          title: input.title.slice(0, 160),
          body: input.body.slice(0, 500),
          url: safeNotificationUrl(input.url),
          tag: input.category,
        }),
        options: { ttl: 3600 },
      }, subscription, vapid);
      const response = await fetch(row.endpoint, request);
      if (response.status === 404 || response.status === 410) {
        await db.from("push_subscriptions").update({
          enabled: false,
          updated_at: new Date().toISOString(),
        }).eq("id", row.id);
        continue;
      }
      if (!response.ok) {
        console.warn("Web Push provider returned a non-success status", response.status);
        continue;
      }
      sent += 1;
    } catch (error) {
      console.error("Web Push delivery failed", error);
    }
  }

  return { notificationId: saved.id as string, sent };
}

export async function notifyPlatformOwner(
  category: NotificationCategory,
  title: string,
  body: string,
  url = "/",
) {
  const db = supabaseAdmin as unknown as { from: (table: string) => any };
  const { data: owners, error } = await db.from("user_roles")
    .select("user_id")
    .eq("role", "owner");
  if (error) throw new Error(`تعذر تحديد مالك المنصة: ${error.message}`);

  const results = [];
  for (const owner of owners ?? []) {
    results.push(await createAndSendUserNotification({
      recipientUserId: owner.user_id,
      tenantId: null,
      audience: "owner",
      category,
      title,
      body,
      url,
    }));
  }
  return results;
}

export async function notifyMerchantTenantOwner(
  tenantId: string,
  category: NotificationCategory,
  title: string,
  body: string,
  url = "/",
) {
  const db = supabaseAdmin as unknown as { from: (table: string) => any };
  const { data: members, error } = await db.from("tenant_memberships")
    .select("user_id")
    .eq("tenant_id", tenantId)
    .eq("role", "owner")
    .eq("status", "active");
  if (error) throw new Error(`تعذر تحديد مدير النشاط: ${error.message}`);

  const results = [];
  for (const member of members ?? []) {
    results.push(await createAndSendUserNotification({
      recipientUserId: member.user_id,
      tenantId,
      audience: "merchant",
      category,
      title,
      body,
      url,
    }));
  }
  return results;
}
