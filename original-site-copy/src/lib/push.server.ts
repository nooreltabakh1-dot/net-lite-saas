import { buildPushPayload, type PushSubscription, type VapidKeys } from "@block65/webcrypto-web-push";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  PUSH_RETRY_CATEGORIES,
  shouldSendPush,
  ANNOUNCEMENT_WHATSAPP_GAP_MS,
  ANNOUNCEMENT_WHATSAPP_DAILY_CAP,
  announcementBudget,
  announcementBatchSize,
} from "./push-policy";
import { scheduledInvoicePeriod } from "./rules";
import type { PlatformWhatsAppTemplateKey } from "./whatsapp-notify-templates";
import { isNotificationAudienceScopeValid } from "./notification-audience-policy";
import { MAX_PUSH_DELIVERY_ATTEMPTS, nextPushRetryAt } from "./push-retry-policy";
import { deleteExpiredRowsInBatches } from "./expired-row-cleanup";
import {
  haveAllPushSubscriptionsBeenHandled,
  markPushSubscriptionDelivered,
  readDeliveredPushSubscriptionIds,
  shouldAttemptPushSubscription,
} from "./push-delivery";
import { sendFcmToUser } from "./fcm.server";

export type NotificationCategory =
  | "invoice_created" | "subscription_status" | "subscription_reminder"
  | "whatsapp_status"
  | "merchant_application" | "subscription_request" | "capacity_request"
  | "problem_report" | "problem_report_update" | "payment_proof" | "platform_announcement"
  | "scheduled_invoice_batch" | "family_discount_expiry" | "we_secondary_coupon_expiry";


type NotificationInput = {
  recipientUserId: string;
  tenantId: string | null;
  audience: "merchant" | "owner";
  category: NotificationCategory;
  title: string;
  body: string;
  url?: string;
  eventId?: string;
  /** Existing notification row to resume from the scheduled retry worker. */
  notificationId?: string;
  /**
   * Values for the WhatsApp mirror of this notification. The greeting is added
   * at send time; anything a template needs and the notification body only
   * holds as prose belongs here.
   */
  whatsappVariables?: Record<string, string>;
  /**
   * The exact WhatsApp template to use, when one category has more than one
   * message: the subscription reminder has one per day.
   */
  whatsappTemplateKey?: PlatformWhatsAppTemplateKey;
};

function vapidConfig(): VapidKeys | null {
  const subject = process.env["VAPID_SUBJECT"];
  const publicKey = process.env["VAPID_PUBLIC_KEY"];
  const privateKey = process.env["VAPID_PRIVATE_KEY"];
  const validSubject = subject?.startsWith("mailto:") || subject?.startsWith("https://");
  const validPublicKey = !!publicKey && /^[A-Za-z0-9_-]{80,100}$/.test(publicKey);
  const validPrivateKey = !!privateKey && /^[A-Za-z0-9_-]{40,50}$/.test(privateKey);
  return validSubject && validPublicKey && validPrivateKey ? { subject, publicKey, privateKey } : null;
}

function safeUrl(value?: string): string {
  return value && value.startsWith("/") && !value.startsWith("//") ? value.slice(0, 500) : "/";
}

/**
 * Mirrors one notification to WhatsApp and marks the row so a retry never
 * sends it twice. The mark also lets a notification created inside Postgres
 * (scheduled invoice batches, SQL announcements) be mirrored when the retry
 * worker resumes it, since those rows never pass through the creation path.
 */
async function mirrorNotificationToWhatsApp(
  input: NotificationInput,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  try {
    const { dispatchNotificationToPlatformWhatsApp, dispatchPlatformWhatsApp } = await import("./platform-whatsapp.server");
    if (input.whatsappTemplateKey) {
      await dispatchPlatformWhatsApp({
        templateKey: input.whatsappTemplateKey,
        tenantId: input.tenantId,
        variables: { "نص_الرسالة": input.body, ...(input.whatsappVariables ?? {}) },
      });
    } else {
      await dispatchNotificationToPlatformWhatsApp({
        category: input.category,
        audience: input.audience,
        tenantId: input.tenantId,
        variables: { "نص_الرسالة": input.body, ...(input.whatsappVariables ?? {}) },
        // Bulk announcements carry their campaign id so the owner screen can show progress.
        ...(input.category === "platform_announcement" && typeof payload["announcementId"] === "string"
          ? { announcementId: payload["announcementId"] }
          : {}),
      });
    }
  } catch (whatsappError) {
    console.warn("Platform WhatsApp mirror failed", whatsappError);
  }
  return { ...payload, whatsappSentAt: new Date().toISOString() };
}

export async function createAndSendUserNotification(input: NotificationInput) {
  const db = supabaseAdmin as unknown as { from: (table: string) => any; rpc: (name: string, args: Record<string, unknown>) => Promise<any> };

  // Re-check the recipient's current global role and tenant ownership on both
  // first delivery and scheduled retries. This also quarantines legacy rows
  // whose audience no longer matches the recipient's account scope.
  const { data: platformOwner, error: ownerError } = await db.from("user_roles")
    .select("user_id").eq("user_id", input.recipientUserId).eq("role", "owner").maybeSingle();
  if (ownerError) throw new Error("تعذر التحقق من صلاحية مستلم الإشعار: " + ownerError.message);

  let activeTenantMember = false;
  if (input.tenantId !== null) {
    const { data: membership, error: membershipError } = await db.from("tenant_memberships")
      .select("user_id").eq("user_id", input.recipientUserId).eq("tenant_id", input.tenantId)
      .eq("status", "active").maybeSingle();
    if (membershipError) throw new Error("تعذر التحقق من عضوية مستلم الإشعار: " + membershipError.message);
    activeTenantMember = !!membership;
  }

  if (!isNotificationAudienceScopeValid(input.audience, input.tenantId, !!platformOwner, activeTenantMember)) {
    if (input.notificationId) {
      const { error: quarantineError } = await db.from("user_notifications").update({
        push_next_attempt_at: null,
        push_claimed_at: null,
      }).eq("id", input.notificationId).is("push_sent_at", null);
      if (quarantineError) throw new Error("تعذر إيقاف إعادة محاولة إشعار خارج نطاق المستلم: " + quarantineError.message);
    }
    console.warn("[Push notification] skipped recipient outside audience scope", {
      audience: input.audience,
      hasTenant: input.tenantId !== null,
      notificationId: input.notificationId ?? null,
    });
    return { notificationId: input.notificationId ?? null, sent: 0, skipped: "audience_scope_mismatch" };
  }

  // In-app-only categories honour their own switch too: when the merchant turned
  // the type off, the history row is not written at all.
  if (!shouldSendPush(input.category) && !input.notificationId) {
    let inAppPreferenceQuery = db.from("notification_preferences").select("enabled")
      .eq("user_id", input.recipientUserId).eq("category", input.category);
    inAppPreferenceQuery = input.tenantId
      ? inAppPreferenceQuery.eq("tenant_id", input.tenantId)
      : inAppPreferenceQuery.is("tenant_id", null);
    const { data: inAppPreference, error: inAppPreferenceError } = await inAppPreferenceQuery.maybeSingle();
    if (inAppPreferenceError) throw new Error(`تعذر قراءة تفضيلات الإشعارات: ${inAppPreferenceError.message}`);
    if (inAppPreference?.enabled === false) {
      return { notificationId: input.notificationId ?? null, sent: 0, skipped: "category_disabled" };
    }
  }

  let notificationId: string | null = null;
  let freshlyCreated = false;
  let notificationPayload: Record<string, unknown> = {};
  let notificationCreatedAt: string | null = null;
  let deliveredSubscriptionIds: string[] = [];
  if (input.notificationId) {
    const { data: existing, error } = await db.from("user_notifications")
      .select("id,payload,push_sent_at,created_at")
      .eq("id", input.notificationId)
      .maybeSingle();
    if (error) throw new Error("تعذر تحميل الإشعار لاستكمال إرساله: " + error.message);
    if (!existing || existing.push_sent_at || existing.payload?.pushSentAt) {
      return { notificationId: input.notificationId, sent: 0, skipped: "already_completed_or_missing" };
    }
    notificationId = existing.id as string;
    notificationCreatedAt = typeof existing.created_at === "string" ? existing.created_at : null;
    notificationPayload = existing.payload && typeof existing.payload === "object" && !Array.isArray(existing.payload)
      ? existing.payload as Record<string, unknown> : {};
    deliveredSubscriptionIds = readDeliveredPushSubscriptionIds(notificationPayload);
  } else if (input.eventId) {
    const { data: existing, error: duplicateError } = await db.from("user_notifications")
      .select("id,payload")
      .eq("recipient_user_id", input.recipientUserId)
      .eq("category", input.category)
      .contains("payload", { eventId: input.eventId })
      .maybeSingle();
    if (duplicateError) throw new Error("تعذر فحص تكرار الإشعار: " + duplicateError.message);
    if (existing?.payload?.pushSentAt) {
      return { notificationId: existing.id as string, sent: 0, skipped: "duplicate" };
    }
    if (existing) {
      notificationId = existing.id as string;
      notificationPayload = existing.payload && typeof existing.payload === "object" && !Array.isArray(existing.payload)
        ? existing.payload as Record<string, unknown> : {};
      deliveredSubscriptionIds = readDeliveredPushSubscriptionIds(notificationPayload);
    } else {
      // Older notification rows are pruned from the visible history. Keep a
      // compact event key so an already-processed business event can never
      // generate a duplicate notification after its history row is removed.
      const { data: archivedEvent, error: archivedEventError } = await db.from("user_notification_event_keys")
        .select("event_id")
        .eq("recipient_user_id", input.recipientUserId)
        .eq("category", input.category)
        .eq("event_id", input.eventId)
        .maybeSingle();
      if (archivedEventError) throw new Error("تعذر فحص سجل منع تكرار الإشعار: " + archivedEventError.message);
      if (archivedEvent) return { notificationId: null, sent: 0, skipped: "duplicate" };
    }
  }
  if (!notificationId) {
    const { data: saved, error: insertError } = await db.from("user_notifications").insert({
      recipient_user_id: input.recipientUserId,
      tenant_id: input.tenantId,
      audience: input.audience,
      category: input.category,
      title: input.title.slice(0, 160),
      body: input.body.slice(0, 500),
      payload: { url: safeUrl(input.url), ...(input.eventId ? { eventId: input.eventId } : {}) },
      // A short initial due time also recovers a worker that crashes after
      // saving the in-app notification but before it can claim the first Push attempt.
      ...(shouldSendPush(input.category) ? { push_next_attempt_at: new Date().toISOString() } : {}),
    }).select("id").single();
    if (insertError?.code === "23505" && input.eventId) {
      // The unique event index closes the concurrent-request race. Reuse the
      // committed notification rather than inserting or pushing a second copy.
      const { data: existing, error: lookupError } = await db.from("user_notifications")
        .select("id,payload")
        .eq("recipient_user_id", input.recipientUserId)
        .eq("category", input.category)
        .contains("payload", { eventId: input.eventId })
        .maybeSingle();
      if (lookupError) {
        throw new Error("تعذر التحقق من إشعار الحدث المكرر: " + lookupError.message);
      }
      if (!existing) {
        const { data: archivedEvent, error: archivedEventError } = await db.from("user_notification_event_keys")
          .select("event_id")
          .eq("recipient_user_id", input.recipientUserId)
          .eq("category", input.category)
          .eq("event_id", input.eventId)
          .maybeSingle();
        if (archivedEventError || !archivedEvent) {
          throw new Error("تعذر التحقق من إشعار الحدث المكرر: " + (archivedEventError?.message ?? insertError.message));
        }
        return { notificationId: null, sent: 0, skipped: "duplicate" };
      }
      if (existing.payload?.pushSentAt) {
        return { notificationId: existing.id as string, sent: 0, skipped: "duplicate" };
      }
      notificationId = existing.id as string;
      notificationPayload = existing.payload && typeof existing.payload === "object" && !Array.isArray(existing.payload)
        ? existing.payload as Record<string, unknown> : {};
      deliveredSubscriptionIds = readDeliveredPushSubscriptionIds(notificationPayload);
    } else if (insertError) {
      throw new Error(`تعذر حفظ الإشعار: ${insertError.message}`);
    } else {
      notificationId = saved.id as string;
      notificationPayload = { url: safeUrl(input.url), ...(input.eventId ? { eventId: input.eventId } : {}) };
      freshlyCreated = true;
    }
  }

  // Every notification that reaches this point also mirrors to WhatsApp, once
  // per business event. A WhatsApp problem is logged and swallowed here so the
  // in-app row and the Push delivery stay exactly as they were.
  if (notificationId && (freshlyCreated || !notificationPayload["whatsappSentAt"])) {
    // freshlyCreated: the normal path. Otherwise the row came from a SQL
    // function and the retry worker is resuming it, so mirror it here once.
    notificationPayload = await mirrorNotificationToWhatsApp(input, notificationPayload);
    const { error: markError } = await db.from("user_notifications")
      .update({ payload: notificationPayload })
      .eq("id", notificationId);
    if (markError) console.warn("Could not record the WhatsApp mirror", markError.message);
  }

  if (!shouldSendPush(input.category)) return { notificationId, sent: 0, skipped: "in_app_only" };

  // A notification written by a database function arrives with no queue time, and
  // the retry worker only ever looks at rows that have one, so it would sit in the
  // history and never reach the phone. Queue it once here. The update is limited
  // to a row that is still unpushed and unqueued, so a second pass can neither
  // queue it again nor send it twice.
  if (notificationId && !notificationPayload["pushSentAt"]) {
    const { error: queueError } = await db.from("user_notifications")
      .update({ push_next_attempt_at: new Date().toISOString() })
      .eq("id", notificationId)
      .is("push_sent_at", null)
      .is("push_next_attempt_at", null);
    if (queueError) console.warn("Could not queue the notification for Push", queueError.message);
  }

  const deferRetry = async (nextAttemptAt: string | null) => {
    const staleClaimAt = new Date(Date.now() - 5 * 60_000).toISOString();
    const { error } = await db.from("user_notifications").update({
      push_next_attempt_at: nextAttemptAt,
      push_claimed_at: null,
    })
      .eq("id", notificationId)
      .is("push_sent_at", null)
      .or(`push_claimed_at.is.null,push_claimed_at.lt.${staleClaimAt}`);
    if (error) throw new Error("تعذر تحديث موعد إعادة محاولة الإشعار: " + error.message);
  };

  let preferenceQuery = db.from("notification_preferences").select("enabled")
    .eq("user_id", input.recipientUserId).eq("category", input.category);
  preferenceQuery = input.tenantId ? preferenceQuery.eq("tenant_id", input.tenantId) : preferenceQuery.is("tenant_id", null);
  const { data: preference, error: preferenceError } = await preferenceQuery.maybeSingle();
  if (preferenceError) throw new Error(`تعذر قراءة تفضيلات الإشعارات: ${preferenceError.message}`);
  if (preference?.enabled === false) {
    await deferRetry(null);
    return { notificationId, sent: 0, skipped: "category_disabled" };
  }

  // Master switch per merchant: when a merchant turns app notifications off,
  // nothing is pushed to them at all. One lookup per send, before any device work.
  if (input.tenantId) {
    const { data: tenantSettings, error: tenantSettingsError } = await db.from("tenants")
      .select("notifications_enabled").eq("id", input.tenantId).maybeSingle();
    if (tenantSettingsError) throw new Error(`تعذر قراءة إعدادات إشعارات النشاط: ${tenantSettingsError.message}`);
    if (tenantSettings && tenantSettings.notifications_enabled === false) {
      await deferRetry(null);
      return { notificationId, sent: 0, skipped: "notifications_disabled" };
    }
  }

  // Android devices get the same notification through Firebase Cloud Messaging.
  // This runs before the browser-device checks below, so an account that only
  // has the Android app still receives its push. fcmSentAt in the payload keeps
  // a retried notification from reaching the same phones twice.
  let fcmSent = 0;
  if (!notificationPayload.fcmSentAt) {
    try {
      fcmSent = await sendFcmToUser(input.recipientUserId, {
        title: input.title,
        body: input.body,
        url: safeUrl(input.url),
      });
      if (fcmSent > 0) {
        notificationPayload = { ...notificationPayload, fcmSentAt: new Date().toISOString() };
      }
    } catch (error) {
      // A Firebase outage must not block the in-app notification or web Push.
      console.error("FCM delivery failed", error);
    }
  }

  let query = db.from("push_subscriptions").select("id,endpoint,p256dh,auth_secret,expiration_time,account_linked_at")
    .eq("user_id", input.recipientUserId).eq("enabled", true);
  query = input.tenantId ? query.eq("tenant_id", input.tenantId) : query.is("tenant_id", null);
  const { data: subscriptions, error: subscriptionError } = await query;
  if (subscriptionError) throw new Error(`تعذر تحميل أجهزة الإشعارات: ${subscriptionError.message}`);

  // Platform announcements are a snapshot for the account that was active on
  // each device when the announcement was created. If the device has since
  // switched accounts, never deliver that old announcement after a later login.
  const eligibleSubscriptions = input.category === "platform_announcement" && notificationCreatedAt
    ? (subscriptions ?? []).filter((row: { account_linked_at?: string | null }) =>
        typeof row.account_linked_at === "string"
        && new Date(row.account_linked_at).getTime() <= new Date(notificationCreatedAt!).getTime())
    : subscriptions;

  if (!eligibleSubscriptions?.length) {
    if (input.category === "platform_announcement") {
      await deferRetry(null);
      return { notificationId, sent: fcmSent, skipped: "device_account_was_not_active_for_announcement" };
    }
    await deferRetry(null);
    return { notificationId, sent: fcmSent, skipped: "no_subscriptions" };
  }

  const vapid = vapidConfig();
  if (!vapid) {
    // Keep a transient configuration issue retryable, but avoid polling every 15 minutes.
    await deferRetry(new Date(Date.now() + 60 * 60_000).toISOString());
    return { notificationId, sent: fcmSent, skipped: "vapid_not_configured" };
  }

  // Claim this notification atomically so concurrent retries cannot send the same
  // event twice. A short lease lets another invocation retry after a crashed worker.
  const claimedAt = new Date();
  const leaseExpiredAt = new Date(claimedAt.getTime() - 5 * 60_000).toISOString();
  const { data: claim, error: claimError } = await db.rpc("claim_notification_push_delivery", {
    p_notification_id: notificationId,
    p_claimed_at: claimedAt.toISOString(),
    p_lease_expired_at: leaseExpiredAt,
  });
  if (claimError) throw new Error(`تعذر حجز إرسال الإشعار: ${claimError.message}`);
  const attemptCount = typeof claim === "number" ? claim : Number(claim);
  if (!Number.isInteger(attemptCount) || attemptCount < 1) {
    return { notificationId, sent: 0, skipped: "duplicate_or_in_progress" };
  }

  let sent = fcmSent;
  let activeClaimAt = claimedAt;
  const subscriptionIds = (eligibleSubscriptions ?? []).map((row: { id: string }) => row.id);
  const persistDeliveredSubscription = async (subscriptionId: string) => {
    const nextDeliveredIds = markPushSubscriptionDelivered(deliveredSubscriptionIds, subscriptionId);
    const nextPayload = { ...notificationPayload, pushDeliveredSubscriptionIds: nextDeliveredIds };
    const { data: saved, error } = await db.from("user_notifications").update({
      payload: nextPayload,
    })
      .eq("id", notificationId)
      .eq("push_claimed_at", activeClaimAt.toISOString())
      .is("push_sent_at", null)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(`تعذر حفظ تسليم جهاز الإشعارات: ${error.message}`);
    if (!saved) throw new Error("فُقد حجز إرسال الإشعار قبل حفظ نتيجة الجهاز.");
    // Update in-memory state only after the database confirms persistence.
    deliveredSubscriptionIds = nextDeliveredIds;
    notificationPayload = nextPayload;
  };

  for (const row of eligibleSubscriptions ?? []) {
    if (!shouldAttemptPushSubscription(row.id, deliveredSubscriptionIds)) continue;
    if (typeof row.endpoint !== "string") continue;
    let endpointHost = "";
    try {
      const parsed = new URL(row.endpoint);
      endpointHost = parsed.hostname.toLowerCase();
      if (parsed.protocol !== "https:" || parsed.username || parsed.password || (parsed.port && parsed.port !== "443")) continue;
    } catch { continue; }
    if (![
      "fcm.googleapis.com",
      "updates.push.services.mozilla.com",
      "web.push.apple.com",
    ].includes(endpointHost) && !endpointHost.endsWith(".notify.windows.com")) continue;

    // Renew the lease before each provider request. A slow batch must not let
    // another worker take over while this worker is still actively delivering.
    const renewedAt = new Date();
    const { data: renewed, error: renewalError } = await db.from("user_notifications")
      .update({ push_claimed_at: renewedAt.toISOString() })
      .eq("id", notificationId)
      .eq("push_claimed_at", activeClaimAt.toISOString())
      .is("push_sent_at", null)
      .select("id")
      .maybeSingle();
    if (renewalError) throw new Error(`تعذر تجديد حجز إرسال الإشعار: ${renewalError.message}`);
    if (!renewed) return { notificationId, sent, skipped: "claim_lost" };
    activeClaimAt = renewedAt;

    const subscription: PushSubscription = {
      endpoint: row.endpoint,
      expirationTime: typeof row.expiration_time === "number" ? row.expiration_time : null,
      keys: { p256dh: row.p256dh, auth: row.auth_secret },
    };
    const providerStartedAt = Date.now();
    const isPlatformAnnouncement = input.category === "platform_announcement";
    try {
      const request = await buildPushPayload({
        data: JSON.stringify({
          title: input.title.slice(0, 160),
          body: input.body.slice(0, 500),
          url: safeUrl(input.url),
          tag: input.eventId ?? (typeof notificationPayload.announcementId === "string"
            ? "platform-announcement:" + notificationPayload.announcementId
            : input.category),
        }),
        options: { ttl: 3600, urgency: "high" },
      }, subscription, vapid);
      const response = await fetch(row.endpoint, { ...request, redirect: "manual", signal: AbortSignal.timeout(30_000) });
      if (response.status === 404 || response.status === 410) {
        const { error: disableError } = await db.from("push_subscriptions")
          .update({ enabled: false, updated_at: new Date().toISOString() }).eq("id", row.id);
        if (disableError) throw new Error(`تعذر تعطيل جهاز Push المنتهي: ${disableError.message}`);
        // A provider-confirmed gone endpoint is terminal and must not block completion.
        await persistDeliveredSubscription(row.id);
        if (isPlatformAnnouncement) console.info("[Platform announcement Push]", {
          result: "expired_subscription",
          status: response.status,
          elapsedMs: Date.now() - providerStartedAt,
        });
      } else if (response.ok) {
        sent += 1;
        await persistDeliveredSubscription(row.id);
        if (isPlatformAnnouncement) console.info("[Platform announcement Push]", {
          result: "provider_accepted",
          status: response.status,
          elapsedMs: Date.now() - providerStartedAt,
        });
      } else {
        if (isPlatformAnnouncement) console.warn("[Platform announcement Push]", {
          result: response.status === 429 ? "provider_throttled" : response.status >= 500 ? "provider_error" : "provider_rejected",
          status: response.status,
          elapsedMs: Date.now() - providerStartedAt,
        });
        else console.warn("Web Push provider returned a non-success status", response.status);
      }
    } catch (error) {
      if (isPlatformAnnouncement) {
        const errorName = error instanceof Error ? error.name : "UnknownError";
        console.warn("[Platform announcement Push]", {
          result: errorName === "TimeoutError" || errorName === "AbortError" ? "timeout" : "request_error",
          errorName: ["TimeoutError", "AbortError", "TypeError", "Error"].includes(errorName) ? errorName : "OtherError",
          elapsedMs: Date.now() - providerStartedAt,
        });
      } else {
        console.error("Web Push delivery failed", error);
      }
    }
  }
  const completed = haveAllPushSubscriptionsBeenHandled(subscriptionIds, deliveredSubscriptionIds);
  const completedAt = completed ? new Date().toISOString() : null;
  const retryAt = completed ? null : nextPushRetryAt(attemptCount);
  const finalPayload = completedAt
    ? { ...notificationPayload, pushSentAt: completedAt }
    : notificationPayload;
  if (!completed && attemptCount >= MAX_PUSH_DELIVERY_ATTEMPTS) {
    console.error("[Web Push] automatic retry limit reached", { notificationId, attemptCount });
  }
  const { data: completion, error: completionError } = await db.from("user_notifications").update({
    push_sent_at: completedAt,
    push_claimed_at: null,
    push_next_attempt_at: retryAt,
    payload: finalPayload,
  })
    .eq("id", notificationId)
    // A worker whose lease expired must not clear or complete a newer worker's claim.
    .eq("push_claimed_at", activeClaimAt.toISOString())
    .select("id")
    .maybeSingle();
  if (completionError) throw new Error(`تعذر حفظ نتيجة إرسال الإشعار: ${completionError.message}`);
  if (!completion) return { notificationId, sent, skipped: "claim_lost" };
  if (input.category === "platform_announcement") {
    console.info("[Platform announcement Push]", {
      result: completed ? "delivery_attempts_completed" : "retry_scheduled",
      audience: input.audience,
      attempt: attemptCount,
      subscriptionCount: subscriptionIds.length,
      providerAcceptedCount: sent,
      retryScheduled: !completed && retryAt !== null,
    });
  }
  return { notificationId, sent, ...(completed ? {} : { pending: true }) };
}

/**
 * Retries only incomplete important Push notifications. A retry reuses the
 * original notification row and per-endpoint success list; it never creates
 * another in-app notification or resends to endpoints already handled.
 */
export async function retryPendingPushNotifications(now = new Date()) {
  const db = supabaseAdmin as unknown as { from: (table: string) => any };
  const cutoff = now.toISOString();
  const leaseExpiredAt = new Date(now.getTime() - 5 * 60_000).toISOString();
  // Recover recent rows that were parked with a NULL retry time after a
  // device was unavailable. Only rows with a currently enabled device and an
  // enabled (or unset) category preference are re-queued.
  const recoveryCutoff = new Date(now.getTime() - 24 * 60 * 60_000).toISOString();
  const { data: unscheduled, error: unscheduledError } = await db.from("user_notifications")
    .select("id,recipient_user_id,tenant_id,category")
    .is("push_sent_at", null)
    .is("push_next_attempt_at", null)
    .gt("created_at", recoveryCutoff)
    .in("category", [...PUSH_RETRY_CATEGORIES])
    .or(`push_claimed_at.is.null,push_claimed_at.lt.${leaseExpiredAt}`)
    .order("created_at", { ascending: true })
    .limit(100);
  if (unscheduledError) throw new Error("تعذر فحص إشعارات Push غير المجدولة: " + unscheduledError.message);

  let recovered = 0;
  const unscheduledRows = unscheduled ?? [];
  const recipientIds = [...new Set(unscheduledRows.map((row: { recipient_user_id: string }) => row.recipient_user_id))];
  if (recipientIds.length) {
    const [preferencesResult, subscriptionsResult] = await Promise.all([
      db.from("notification_preferences")
        .select("user_id,tenant_id,category,enabled")
        .in("user_id", recipientIds)
        .in("category", [...PUSH_RETRY_CATEGORIES]),
      db.from("push_subscriptions")
        .select("user_id,tenant_id")
        .in("user_id", recipientIds)
        .eq("enabled", true),
    ]);
    if (preferencesResult.error) throw new Error("تعذر فحص تفضيلات الإشعارات غير المجدولة: " + preferencesResult.error.message);
    if (subscriptionsResult.error) throw new Error("تعذر فحص أجهزة الإشعارات غير المجدولة: " + subscriptionsResult.error.message);

    const scopeKey = (userId: string, tenantId: string | null) => JSON.stringify([userId, tenantId]);
    const categoryKey = (userId: string, tenantId: string | null, category: string) => JSON.stringify([userId, tenantId, category]);
    const enabledDevices = new Set((subscriptionsResult.data ?? []).map((row: { user_id: string; tenant_id: string | null }) => scopeKey(row.user_id, row.tenant_id)));
    const disabledPreferences = new Set((preferencesResult.data ?? [])
      .filter((row: { enabled: boolean }) => row.enabled === false)
      .map((row: { user_id: string; tenant_id: string | null; category: string }) => categoryKey(row.user_id, row.tenant_id, row.category)));
    const recoverableIds = unscheduledRows.filter((row: {
      id: string; recipient_user_id: string; tenant_id: string | null; category: string;
    }) => enabledDevices.has(scopeKey(row.recipient_user_id, row.tenant_id))
      && !disabledPreferences.has(categoryKey(row.recipient_user_id, row.tenant_id, row.category)))
      .map((row: { id: string }) => row.id);

    if (recoverableIds.length) {
      const { data: requeued, error: requeueError } = await db.from("user_notifications")
        .update({ push_next_attempt_at: cutoff, push_claimed_at: null })
        .in("id", recoverableIds)
        .is("push_sent_at", null)
        .is("push_next_attempt_at", null)
        .or(`push_claimed_at.is.null,push_claimed_at.lt.${leaseExpiredAt}`)
        .select("id");
      if (requeueError) throw new Error("تعذر إعادة جدولة إشعارات Push المتوقفة: " + requeueError.message);
      recovered = requeued?.length ?? 0;
    }
  }

  const { data: pending, error } = await db.from("user_notifications")
    .select("id,recipient_user_id,tenant_id,audience,category,title,body,payload,push_attempt_count")
    .is("push_sent_at", null)
    .gte("push_attempt_count", 0)
    .lt("push_attempt_count", MAX_PUSH_DELIVERY_ATTEMPTS)
    .gt("created_at", new Date(now.getTime() - 24 * 60 * 60_000).toISOString())
    .lte("push_next_attempt_at", cutoff)
    .or(`push_claimed_at.is.null,push_claimed_at.lt.${leaseExpiredAt}`)
    .in("category", [...PUSH_RETRY_CATEGORIES])
.order("push_next_attempt_at", { ascending: true })
    .limit(50);
  if (error) throw new Error("تعذر تحميل إشعارات Push التي تحتاج إلى إعادة المحاولة: " + error.message);

  let attempted = 0;
  let sent = 0;
  let pendingCount = 0;
  let failed = 0;
  // Announcements never ride this sweep: they are paced one at a time by
  // sendPacedAnnouncementBatch on its own one-minute schedule.
  const allRows = (pending ?? []).filter((row: { category: string }) => row.category !== "platform_announcement");
  const rows = allRows;
  // Keep concurrent provider traffic bounded; each notification itself sends
  // to its endpoints sequentially and persists each endpoint result.
  for (let offset = 0; offset < rows.length; offset += 5) {
    const batch = rows.slice(offset, offset + 5);
    const results = await Promise.allSettled(batch.map(async (row: {
      id: string;
      recipient_user_id: string;
      tenant_id: string | null;
      audience: "merchant" | "owner";
      category: NotificationCategory;
      title: string;
      body: string;
      payload: unknown;
    }) => {
      const payload = row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
        ? row.payload as Record<string, unknown> : {};
      return createAndSendUserNotification({
        notificationId: row.id,
        recipientUserId: row.recipient_user_id,
        tenantId: row.tenant_id,
        audience: row.audience,
        category: row.category,
        title: row.title,
        body: row.body,
        url: typeof payload.url === "string" ? payload.url : "/",
        ...(typeof payload.eventId === "string" ? { eventId: payload.eventId } : {}),
      });
    }));
    for (const result of results) {
      attempted += 1;
      if (result.status === "rejected") {
        failed += 1;
        console.error("[Scheduled Push retry] failed", result.reason);
      } else {
        sent += result.value.sent;
        if ("pending" in result.value && result.value.pending) pendingCount += 1;
      }
    }
  }

  return {
    scanned: allRows.length,
    attempted,
    sent,
    pending: pendingCount,
    failed,
    recovered,
    hasMore: allRows.length === 50,
  };
}

/** Deliver one queued platform announcement by its existing in-app notification row. */
export async function dispatchPlatformAnnouncementPush(notificationId: string) {
  const db = supabaseAdmin as unknown as { from: (table: string) => any };
  const { data: row, error } = await db.from("user_notifications")
    .select("id,recipient_user_id,tenant_id,audience,category,title,body,payload")
    .eq("id", notificationId)
    .eq("category", "platform_announcement")
    .eq("audience", "merchant")
    .maybeSingle();
  if (error) throw new Error("تعذر تحميل إعلان المنصة من طابور الإرسال: " + error.message);
  if (!row) return { sent: 0, skipped: "missing_or_out_of_scope" };
  const payload = row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
    ? row.payload as Record<string, unknown> : {};
  return createAndSendUserNotification({
    notificationId: row.id,
    recipientUserId: row.recipient_user_id,
    tenantId: row.tenant_id,
    audience: "merchant",
    category: "platform_announcement",
    title: row.title,
    body: row.body,
    url: typeof payload.url === "string" ? payload.url : "/",
    ...(typeof payload.eventId === "string" ? { eventId: payload.eventId } : {}),
  });
}

export async function notifyPlatformOwner(category: NotificationCategory, title: string, body: string, url = "/", eventId?: string, whatsappVariables?: Record<string, string>) {
  const db = supabaseAdmin as unknown as { from: (table: string) => any };
  const { data: owners, error } = await db.from("user_roles").select("user_id").eq("role", "owner");
  if (error) throw new Error(`تعذر تحديد مالك المنصة: ${error.message}`);
  const results = [];
  for (const owner of owners ?? []) {
    results.push(await createAndSendUserNotification({
      recipientUserId: owner.user_id, tenantId: null, audience: "owner", category, title, body, url,
      ...(eventId ? { eventId } : {}),
      ...(whatsappVariables ? { whatsappVariables } : {}),
    }));
  }
  return results;
}

export async function notifyMerchantTenantOwner(tenantId: string, category: NotificationCategory, title: string, body: string, url = "/", eventId?: string, whatsappVariables?: Record<string, string>, options?: { whatsappTemplateKey?: PlatformWhatsAppTemplateKey }) {
  const db = supabaseAdmin as unknown as { from: (table: string) => any };
  const { data: members, error } = await db.from("tenant_memberships").select("user_id")
    .eq("tenant_id", tenantId).eq("role", "owner").eq("status", "active");
  if (error) throw new Error(`تعذر تحديد مدير النشاط: ${error.message}`);

  // The platform owner may retain a legacy tenant membership. Global owner
  // identity always wins: never create merchant-audience notifications for it.
  const memberIds = [...new Set((members ?? []).map((member: { user_id: string }) => member.user_id))];
  if (!memberIds.length) return [];
  const { data: platformOwners, error: ownerLookupError } = await db.from("user_roles")
    .select("user_id").eq("role", "owner").in("user_id", memberIds);
  if (ownerLookupError) throw new Error(`تعذر استبعاد مالك المنصة من إشعارات التجار: ${ownerLookupError.message}`);
  const platformOwnerIds = new Set((platformOwners ?? []).map((owner: { user_id: string }) => owner.user_id));

  const results = [];
  for (const member of members ?? []) {
    if (platformOwnerIds.has(member.user_id)) continue;
    results.push(await createAndSendUserNotification({
      recipientUserId: member.user_id, tenantId, audience: "merchant", category, title, body, url,
      ...(eventId ? { eventId } : {}),
      ...(whatsappVariables ? { whatsappVariables } : {}),
      ...(options?.whatsappTemplateKey ? { whatsappTemplateKey: options.whatsappTemplateKey } : {}),
    }));
  }
  return results;
}


/**
 * Removes expired pre-approval browser Push subscriptions only.
 * These rows are temporary, are ignored by the approval flow after expires_at,
 * and have a dedicated expiry index. Approved merchant subscriptions are untouched.
 */
export async function cleanupExpiredPendingApplicationPushSubscriptions(now = new Date()) {
  const db = supabaseAdmin as unknown as { from: (table: string) => any };
  const cutoff = now.toISOString();

  return deleteExpiredRowsInBatches({
    cutoff,
    batchSize: 500,
    maxBatches: 10,
    loadBatch: async (expiryCutoff, limit) => {
      const { data, error } = await db.from("pending_application_push_subscriptions")
        .select("id")
        .lte("expires_at", expiryCutoff)
        .order("expires_at", { ascending: true })
        .limit(limit);
      if (error) throw new Error("تعذر تحميل اشتراكات Push المؤقتة المنتهية: " + error.message);
      return (data ?? []) as { id: string }[];
    },
    deleteBatch: async (ids, expiryCutoff) => {
      const { data, error } = await db.from("pending_application_push_subscriptions")
        .delete()
        .in("id", ids)
        // Re-check expiry at deletion time so a concurrently renewed row survives.
        .lte("expires_at", expiryCutoff)
        .select("id");
      if (error) throw new Error("تعذر حذف اشتراكات Push المؤقتة المنتهية: " + error.message);
      return data?.length ?? 0;
    },
  });
}

/** Issues scheduled renewal invoices independently per tenant on the 12th and 28th Cairo calendar days. */
export async function issueScheduledRenewalInvoices() {
  const db = supabaseAdmin as unknown as {
    rpc: (name: string, args?: Record<string, unknown>) => Promise<any>;
  };
  const { data: todayValue, error: todayError } = await db.rpc("cairo_today");
  if (todayError) throw new Error("تعذر تحديد تاريخ القاهرة لإصدار فواتير التجديد: " + todayError.message);

  const today = typeof todayValue === "string" ? todayValue.slice(0, 10) : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) {
    throw new Error("أرجعت عملية تحديد تاريخ القاهرة تاريخًا غير صالح.");
  }
  const period = scheduledInvoicePeriod(today);
  if (!period) return { created: 0 };

  const { data: tenantIdsValue, error: tenantsError } = await db.rpc(
    "tenants_due_scheduled_invoices",
    { p_period: period },
  );
  if (tenantsError) throw new Error("تعذر تحميل الأنشطة المستحقة لفواتير التجديد: " + tenantsError.message);
  if (!Array.isArray(tenantIdsValue)) {
    throw new Error("أرجعت قائمة الأنشطة المستحقة لفواتير التجديد نتيجة غير صالحة.");
  }

  if (!tenantIdsValue.every((tenantId) => typeof tenantId === "string")) {
    throw new Error("أرجعت قائمة الأنشطة المستحقة معرفات غير صالحة.");
  }
  const tenantIds = tenantIdsValue as string[];
  let created = 0;
  const batchSize = 25;
  for (let offset = 0; offset < tenantIds.length; offset += batchSize) {
    if (offset > 0) await new Promise((resolve) => setTimeout(resolve, 200));
    const batch = tenantIds.slice(offset, offset + batchSize);
    for (const tenantId of batch) {
      try {
        const { data, error } = await db.rpc("issue_scheduled_renewal_invoices_for_tenant", {
          p_tenant_id: tenantId,
          p_period: period,
        });
        if (error) {
          console.error("[Scheduled renewal invoices] tenant failed", { tenantId, error: error.message });
          continue;
        }
        const count = typeof data === "number" ? data : Number(data ?? 0);
        if (!Number.isInteger(count) || count < 0) {
          console.error("[Scheduled renewal invoices] tenant returned an invalid count", { tenantId });
          continue;
        }
        created += count;
      } catch (error) {
        console.error("[Scheduled renewal invoices] tenant failed", {
          tenantId,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    }
  }
  return { created };
}

/** Issues scheduled invoices and immediately starts delivery of their queued merchant notifications. */
export async function issueScheduledRenewalInvoicesAndDispatchPush() {
  const invoices = await issueScheduledRenewalInvoices();
  if (invoices.created === 0) return invoices;
  const push = await retryPendingPushNotifications();
  return { ...invoices, push };
}

/** Runs from the Cloudflare daily cron; no browser or merchant session is required. */
/** The calendar date in Cairo, as yyyy-mm-dd, for a moment in time. */
function cairoDateKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Whole days from one Cairo date to another: 0 means the same day. */
function cairoDayDifference(later: Date, earlier: Date): number {
  const a = Date.parse(cairoDateKey(later));
  const b = Date.parse(cairoDateKey(earlier));
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.NaN;
  return Math.round((a - b) / 86_400_000);
}

export async function sendDailySubscriptionReminders() {
  const db = supabaseAdmin as unknown as { from: (table: string) => any };

  // Free mode pauses every subscription clock, so no reminder may go out while
  // the whole platform is free: the dates only move when free mode ends.
  const { data: freeModeRow, error: freeModeError } = await db.from("platform_billing_settings")
    .select("free_mode").eq("id", true).maybeSingle();
  if (freeModeError) throw new Error("تعذر التحقق من وضع المجانية قبل إرسال التذكيرات: " + freeModeError.message);
  if (freeModeRow?.free_mode === true) return { tenantsNotified: 0, skippedForFreeMode: true };

  // Resolve the single platform owner's legacy tenant and fail closed if the
  // owner identity cannot be resolved. The owner must never receive merchant
  // subscription reminders from the merchant-facing scheduled job.
  const { data: ownerRole, error: ownerRoleError } = await db.from("user_roles")
    .select("user_id").eq("role", "owner").limit(1).maybeSingle();
  if (ownerRoleError) throw new Error("تعذر تحديد مالك المنصة لاستثناء حسابه من التذكيرات: " + ownerRoleError.message);
  if (!ownerRole?.user_id) throw new Error("تعذر تحديد مالك المنصة؛ تم إيقاف تذكيرات التجار احترازيًا.");

  const { data: ownerMembership, error: ownerMembershipError } = await db.from("tenant_memberships")
    .select("tenant_id").eq("user_id", ownerRole.user_id).eq("role", "owner").limit(1).maybeSingle();
  if (ownerMembershipError) throw new Error("تعذر تحديد نشاط مالك المنصة: " + ownerMembershipError.message);
  if (!ownerMembership?.tenant_id) throw new Error("تعذر تحديد نشاط مالك المنصة؛ تم إيقاف تذكيرات التجار احترازيًا.");

  const now = Date.now();
  const { data: releaseSettings, error: releaseSettingsError } = await db.from("platform_release_settings")
    .select("test_tenant_id").eq("id", true).maybeSingle();
  if (releaseSettingsError) throw new Error("تعذر تحديد حساب الاختبار قبل إرسال تذكيرات الاشتراك: " + releaseSettingsError.message);
  const testTenantId = typeof releaseSettings?.test_tenant_id === "string" ? releaseSettings.test_tenant_id : null;

  const reminders = [];
  const pageSize = 500;
  for (let from = 0; ; from += pageSize) {
    let query = db.from("platform_subscriptions")
      .select("tenant_id,ends_at,status")
      .eq("status", "active")
      .not("ends_at", "is", null)
      .neq("tenant_id", ownerMembership.tenant_id)
      .order("tenant_id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (testTenantId) query = query.neq("tenant_id", testTenantId);
    const { data: subscriptions, error } = await query;
    if (error) throw new Error("تعذر تحميل الاشتراكات للتذكير: " + error.message);

    for (const subscription of subscriptions ?? []) {
      const endTime = new Date(subscription.ends_at).getTime();
      if (!Number.isFinite(endTime)) continue;
      // Whole days between the two Cairo dates, not hours rounded up: a
      // subscription ending at 11 tonight is "tomorrow", not "today", and the
      // day-of reminder lands on the day it ends rather than the morning after.
      const daysLeft = cairoDayDifference(new Date(endTime), new Date(now));
      if (![7, 1, 0].includes(daysLeft)) continue;
      const body = daysLeft === 0
        ? "اشتراك نشاطك ينتهي اليوم. جدّده من قسم الاشتراك قبل ما التعديلات تتوقف."
        : daysLeft === 1
          ? "اشتراك نشاطك ينتهي بكرة. جدّده من قسم الاشتراك قبل ما التعديلات تتوقف."
          : "باقي 7 أيام على انتهاء اشتراك نشاطك. جدّده من قسم الاشتراك قبل ما التعديلات تتوقف.";
      reminders.push(await notifyMerchantTenantOwner(
        subscription.tenant_id,
        "subscription_reminder",
        daysLeft === 0 ? "اشتراكك ينتهي اليوم" : daysLeft === 1 ? "اشتراكك ينتهي بكرة" : "باقي 7 أيام على انتهاء الاشتراك",
        body,
        "/subscription",
        "subscription-reminder:" + subscription.tenant_id + ":" + subscription.ends_at + ":" + daysLeft,
        undefined,
        {
          whatsappTemplateKey:
            daysLeft === 0 ? "subscription_reminder_0d" : daysLeft === 1 ? "subscription_reminder_1d" : "subscription_reminder_7d",
        },
      ));
    }

    if (!subscriptions || subscriptions.length < pageSize) break;
  }
  return { tenantsNotified: reminders.length };
}


export async function sendPushTestToUser(recipientUserId: string, tenantId: string | null, endpoint: string) {
  const db = supabaseAdmin as unknown as { from: (table: string) => any };
  const vapid = vapidConfig();
  if (!vapid) throw new Error("مفاتيح الإشعارات غير مضبوطة على الخادم");

  let query = db.from("push_subscriptions").select("id,endpoint,p256dh,auth_secret,expiration_time")
    .eq("user_id", recipientUserId).eq("enabled", true).eq("endpoint", endpoint);
  query = tenantId ? query.eq("tenant_id", tenantId) : query.is("tenant_id", null);
  const { data: subscriptions, error } = await query;
  if (error) throw new Error("تعذر تحميل تسجيل هذا الجهاز: " + error.message);
  if (!subscriptions?.length) {
    throw new Error("هذا الجهاز غير مسجل كجهاز إشعارات نشط لهذا الحساب. أوقف الإشعارات ثم فعّلها مرة أخرى.");
  }

  let sent = 0;
  for (const row of subscriptions) {
    let host = "";
    try {
      const parsed = new URL(row.endpoint);
      host = parsed.hostname.toLowerCase();
      if (parsed.protocol !== "https:" || parsed.username || parsed.password || (parsed.port && parsed.port !== "443")) {
        throw new Error("عنوان خدمة الإشعارات المسجل غير صالح لهذا الجهاز.");
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes("عنوان خدمة")) throw error;
      throw new Error("تعذر التحقق من عنوان خدمة الإشعارات لهذا الجهاز.");
    }
    if (!["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"].includes(host)
      && !host.endsWith(".notify.windows.com")) {
      throw new Error("خدمة الإشعارات المسجلة لهذا الجهاز غير مدعومة.");
    }

    const request = await buildPushPayload({
      data: JSON.stringify({
        title: "اختبار إشعارات Net Lite",
        body: "تمام! الإشعارات وصلت لهذا الجهاز بنجاح.",
        url: "/",
        tag: "net-lite-push-test",
      }),
      options: { ttl: 300, urgency: "high" },
    }, {
      endpoint: row.endpoint,
      expirationTime: typeof row.expiration_time === "number" ? row.expiration_time : null,
      keys: { p256dh: row.p256dh, auth: row.auth_secret },
    }, vapid);

    let response: Response;
    try {
      response = await fetch(row.endpoint, {
        ...request,
        redirect: "manual",
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "UnknownError";
      if (name === "TimeoutError" || name === "AbortError") {
        throw new Error("انتهت مهلة الاتصال بخدمة الإشعارات. حاول مرة أخرى بعد التأكد من اتصال الإنترنت.");
      }
      throw new Error("تعذر الاتصال بخدمة الإشعارات (" + name + ").");
    }

    if (response.status === 404 || response.status === 410) {
      const { error: disableError } = await db.from("push_subscriptions")
        .update({ enabled: false, updated_at: new Date().toISOString() }).eq("id", row.id);
      if (disableError) throw new Error("انتهى تسجيل الإشعارات القديم وتعذر تحديث حالته: " + disableError.message);
      throw new Error("انتهى تسجيل الإشعارات لهذا الجهاز. أعد تفعيل الإشعارات لإنشاء تسجيل جديد.");
    }
    if (!response.ok) {
      throw new Error("رفضت خدمة الإشعارات طلب الاختبار (HTTP " + response.status + ").");
    }
    sent += 1;
  }
  return { sent };
}

/**
 * Sends the next few platform announcement messages, one at a time with a gap.
 * Runs on its own one-minute schedule: a QR-linked WhatsApp number that blasts
 * a batch gets banned, which would stop every other message too.
 */
export async function sendPacedAnnouncementBatch() {
  const db = supabaseAdmin as unknown as { from: (table: string) => any };
  const now = new Date();
  const { data: pending, error } = await db.from("user_notifications")
    .select("id,recipient_user_id,tenant_id,audience,category,title,body,payload")
    .is("push_sent_at", null)
    .eq("category", "platform_announcement")
    .eq("audience", "merchant")
    .gt("created_at", new Date(now.getTime() - 24 * 60 * 60_000).toISOString())
    .order("created_at", { ascending: true })
    .limit(50);
  if (error) throw new Error("تعذر تحميل إعلانات المنصة المعلقة: " + error.message);
  const rows = (pending ?? []).filter((row: { payload: unknown }) => {
    const payload = row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
      ? row.payload as Record<string, unknown> : {};
    return !payload["whatsappSentAt"];
  });
  if (!rows.length) return { sent: 0, failed: 0, stopped: null, pending: 0 };

  const since = new Date(now.getTime() - 24 * 60 * 60_000).toISOString();
  const { count: sentToday, error: capError } = await db.from("platform_whatsapp_sends")
    .select("id", { count: "exact", head: true })
    .eq("template_key", "platform_announcement")
    .gte("created_at", since);
  if (capError) throw new Error("تعذر حساب عدد رسائل الإعلانات المرسلة اليوم: " + capError.message);
  const budget = announcementBudget(sentToday ?? 0, ANNOUNCEMENT_WHATSAPP_DAILY_CAP);
  const batchSize = announcementBatchSize(rows.length, budget);
  if (batchSize === 0) return { sent: 0, failed: 0, stopped: "daily_cap" as const, pending: rows.length };

  let sent = 0;
  let failed = 0;
  for (let index = 0; index < batchSize; index += 1) {
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, ANNOUNCEMENT_WHATSAPP_GAP_MS));
    const row = rows[index];
    const payload = row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
      ? row.payload as Record<string, unknown> : {};
    try {
      await createAndSendUserNotification({
        notificationId: row.id,
        recipientUserId: row.recipient_user_id,
        tenantId: row.tenant_id,
        audience: row.audience,
        category: row.category,
        title: row.title,
        body: row.body,
        url: typeof payload.url === "string" ? payload.url : "/",
        ...(typeof payload.eventId === "string" ? { eventId: payload.eventId } : {}),
      });
      sent += 1;
    } catch (announcementError) {
      failed += 1;
      console.error("[Announcement sender] failed", announcementError);
    }
  }
  return { sent, failed, stopped: null, pending: rows.length - sent - failed };
}
