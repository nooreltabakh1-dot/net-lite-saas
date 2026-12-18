import { buildPushPayload, type PushSubscription, type VapidKeys } from "@block65/webcrypto-web-push";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const db = supabaseAdmin as unknown as { from: (table: string) => any };

function vapidConfig(): VapidKeys | null {
  const subject = process.env["VAPID_SUBJECT"];
  const publicKey = process.env["VAPID_PUBLIC_KEY"];
  const privateKey = process.env["VAPID_PRIVATE_KEY"];
  if (!(subject?.startsWith("mailto:") || subject?.startsWith("https://"))
    || !publicKey || !/^[A-Za-z0-9_-]{80,100}$/.test(publicKey)
    || !privateKey || !/^[A-Za-z0-9_-]{40,50}$/.test(privateKey)) return null;
  return { subject, publicKey, privateKey };
}

function cairoDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return value("year") + "-" + value("month") + "-" + value("day");
}

function addDays(date: string, days: number) {
  const value = new Date(date + "T12:00:00.000Z");
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function validEndpoint(value: string) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && !url.username && !url.password
      && (!url.port || url.port === "443")
      && (host === "fcm.googleapis.com" || host === "updates.push.services.mozilla.com"
        || host === "web.push.apple.com" || host.endsWith(".notify.windows.com"));
  } catch { return false; }
}

function retryTime(attempt: number) {
  const minutes = Math.min(6 * 60, 5 * 2 ** Math.max(0, attempt - 1));
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

/** Idempotently creates today's customer reminders and delivers due rows. Safe to run on each five-minute cron tick. */
export async function processFamilyDiscountPushReminders() {
  const vapid = vapidConfig();
  if (!vapid) return { skipped: "vapid_not_configured", created: 0, attempted: 0, sent: 0, failed: 0 };
  const today = cairoDate();
  const latest = addDays(today, 5);
  const { data: settings, error: settingsError } = await db.from("tenant_settings")
    .select("tenant_id,business_name").eq("family_discount_push_enabled", true).limit(1000);
  if (settingsError) throw new Error("تعذر تحميل إعدادات تذكيرات خطوط العائلة: " + settingsError.message);
  const tenants = settings ?? [];
  const tenantNames = new Map(tenants.map((row: { tenant_id: string; business_name: string | null }) => [row.tenant_id, row.business_name || "نشاطك"]));
  const tenantIds = tenants.map((row: { tenant_id: string }) => row.tenant_id);
  let created = 0;
  if (tenantIds.length) {
    const { data: groups, error: groupsError } = await db.from("family_groups")
      .select("tenant_id,group_number,name,expiry_date")
      .in("tenant_id", tenantIds).gte("expiry_date", today).lte("expiry_date", latest).limit(2000);
    if (groupsError) throw new Error("تعذر تحميل خطوط العائلة ذات الخصم القريب: " + groupsError.message);
    for (const group of groups ?? []) {
      const { data: lines, error: linesError } = await db.from("subscriptions")
        .select("customer_id").eq("tenant_id", group.tenant_id).eq("family_number", group.group_number).eq("status", "active");
      if (linesError) throw new Error("تعذر تحميل عملاء خط العائلة: " + linesError.message);
      const customerIds = [...new Set((lines ?? []).map((line: { customer_id: string }) => line.customer_id))];
      if (!customerIds.length) continue;
      const { data: customers, error: customersError } = await db.from("customers")
        .select("id").eq("tenant_id", group.tenant_id).in("id", customerIds).neq("status", "archived");
      if (customersError) throw new Error("تعذر التحقق من عملاء خط العائلة: " + customersError.message);
      const rows = (customers ?? []).map((customer: { id: string }) => ({
        tenant_id: group.tenant_id, customer_id: customer.id, group_number: group.group_number,
        expiry_date: group.expiry_date, reminder_date: today, state: "pending",
        next_attempt_at: new Date().toISOString(),
      }));
      if (rows.length) {
        const { data: inserted, error: insertError } = await db.from("family_discount_push_deliveries")
          .upsert(rows, { onConflict: "tenant_id,customer_id,group_number,expiry_date,reminder_date", ignoreDuplicates: true })
          .select("id");
        if (insertError) throw new Error("تعذر إنشاء سجل تذكيرات العملاء: " + insertError.message);
        created += inserted?.length ?? 0;
      }
    }
  }

  const now = new Date();
  const staleClaim = new Date(now.getTime() - 5 * 60_000).toISOString();
  const { data: candidates, error: candidatesError } = await db.from("family_discount_push_deliveries")
    .select("id,tenant_id,customer_id,group_number,expiry_date,reminder_date,attempts")
    .in("state", ["pending", "failed"]).lte("next_attempt_at", now.toISOString())
    .or("claimed_at.is.null,claimed_at.lt." + staleClaim)
    .lte("reminder_date", today).gte("reminder_date", addDays(today, -1)).limit(100);
  if (candidatesError) throw new Error("تعذر تحميل تذكيرات العملاء المعلقة: " + candidatesError.message);

  let attempted = 0, sent = 0, failed = 0;
  for (const item of candidates ?? []) {
    // Conditional state transition is the claim: concurrent cron invocations can only claim once.
    const { data: claim, error: claimError } = await db.from("family_discount_push_deliveries")
      .update({ state: "sending", claimed_at: now.toISOString(), attempts: item.attempts + 1, updated_at: now.toISOString() })
      .eq("id", item.id).in("state", ["pending", "failed"])
      .or("claimed_at.is.null,claimed_at.lt." + staleClaim).select("id").maybeSingle();
    if (claimError) throw new Error("تعذر حجز تذكير العميل للإرسال: " + claimError.message);
    if (!claim) continue;
    attempted++;

    try {
      const [{ data: setting }, { data: customer }, { data: group }, { data: activeLine }, { data: devices, error: devicesError }] = await Promise.all([
        db.from("tenant_settings").select("family_discount_push_enabled,business_name").eq("tenant_id", item.tenant_id).maybeSingle(),
        db.from("customers").select("name,status").eq("tenant_id", item.tenant_id).eq("id", item.customer_id).maybeSingle(),
        db.from("family_groups").select("name,expiry_date").eq("tenant_id", item.tenant_id).eq("group_number", item.group_number).maybeSingle(),
        db.from("subscriptions").select("id").eq("tenant_id", item.tenant_id).eq("customer_id", item.customer_id).eq("family_number", item.group_number).eq("status", "active").limit(1).maybeSingle(),
        db.from("family_discount_push_subscriptions").select("id,endpoint,p256dh,auth_secret").eq("tenant_id", item.tenant_id).eq("customer_id", item.customer_id).eq("group_number", item.group_number).eq("enabled", true),
      ]);
      if (devicesError) throw devicesError;
      if (!setting?.family_discount_push_enabled || !customer || customer.status === "archived" || !group?.expiry_date
        || group.expiry_date !== item.expiry_date || !activeLine) {
        await db.from("family_discount_push_deliveries").update({ state: "sent", sent_at: now.toISOString(), claimed_at: null, last_error: null }).eq("id", item.id);
        continue;
      }
      if (!devices?.length) {
        throw new Error("no_active_customer_device");
      }

      const daysLeft = Math.round((new Date(item.expiry_date + "T12:00:00.000Z").getTime()
        - new Date(item.reminder_date + "T12:00:00.000Z").getTime()) / 86_400_000);
      const title = daysLeft === 0 ? "خصم خط العائلة ينتهي اليوم" : "تذكير بموعد انتهاء خصم خط العائلة";
      const dayText = daysLeft === 0 ? "اليوم" : "متبقي " + daysLeft + " أيام";
      const body = (setting.business_name || "نشاطك") + ": " + dayText + " على انتهاء خصم خط " + (group.name || item.group_number)
        + ". تاريخ الانتهاء " + item.expiry_date + ".";
      let providerFailure = false;
      for (const device of devices as Array<{ id: string; endpoint: string; p256dh: string; auth_secret: string }>) {
        if (!validEndpoint(device.endpoint)) {
          await db.from("family_discount_push_subscriptions").update({ enabled: false, updated_at: new Date().toISOString() }).eq("id", device.id);
          continue;
        }
        const subscription: PushSubscription = { endpoint: device.endpoint, expirationTime: null, keys: { p256dh: device.p256dh, auth: device.auth_secret } };
        try {
          const request = await buildPushPayload({
            data: JSON.stringify({ title, body, url: "/", tag: "family-discount:" + item.group_number + ":" + item.expiry_date + ":" + item.reminder_date }),
            options: { ttl: 86_400, urgency: "high" },
          }, subscription, vapid);
          const response = await fetch(device.endpoint, { ...request, redirect: "manual", signal: AbortSignal.timeout(20_000) });
          if (response.status === 404 || response.status === 410) {
            await db.from("family_discount_push_subscriptions").update({ enabled: false, updated_at: new Date().toISOString() }).eq("id", device.id);
          } else if (!response.ok) providerFailure = true;
        } catch {
          providerFailure = true;
        }
      }
      if (providerFailure) throw new Error("push_provider_delivery_failed");
      await db.from("family_discount_push_deliveries").update({
        state: "sent", sent_at: new Date().toISOString(), claimed_at: null, last_error: null, updated_at: new Date().toISOString(),
      }).eq("id", item.id);
      sent++;
    } catch (error) {
      const message = error instanceof Error ? error.message : "delivery_failed";
      const attempt = item.attempts + 1;
      const terminal = attempt >= 12 || message === "no_active_customer_device";
      await db.from("family_discount_push_deliveries").update({
        state: terminal ? "failed" : "failed",
        next_attempt_at: terminal ? new Date(addDays(today, 2) + "T00:00:00.000Z").toISOString() : retryTime(attempt),
        claimed_at: null, last_error: message.slice(0, 300), updated_at: new Date().toISOString(),
      }).eq("id", item.id);
      failed++;
    }
  }
  return { cairoDate: today, created, attempted, sent, failed };
}
