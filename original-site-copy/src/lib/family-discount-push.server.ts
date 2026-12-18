import { buildPushPayload, type PushSubscription, type VapidKeys } from "@block65/webcrypto-web-push";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const db = supabaseAdmin as unknown as { from: (table: string) => any };

const PAGE_SIZE = 1000;

async function readAllRows<T>(queryForPage: (from: number, to: number) => any, label: string): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await queryForPage(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(label + ": " + error.message);
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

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
  const tenants = await readAllRows<{ tenant_id: string }>(
    (from, to) => db.from("tenant_settings").select("tenant_id")
      .eq("family_discount_push_enabled", true).order("tenant_id").range(from, to),
    "تعذر تحميل إعدادات تذكيرات خطوط العائلة",
  );
  const tenantIds = tenants.map((row) => row.tenant_id);
  let created = 0;
  if (tenantIds.length) {
    // Keep each PostgREST IN filter bounded; very large tenant lists can exceed URL limits.
    const groups: Array<{ tenant_id: string; group_number: string; name: string | null; expiry_date: string }> = [];
    for (let tenantOffset = 0; tenantOffset < tenantIds.length; tenantOffset += 200) {
      const tenantBatch = tenantIds.slice(tenantOffset, tenantOffset + 200);
      const tenantGroups = await readAllRows<{ tenant_id: string; group_number: string; name: string | null; expiry_date: string }>(
        (from, to) => db.from("family_groups").select("tenant_id,group_number,name,expiry_date")
          .in("tenant_id", tenantBatch).gte("expiry_date", today).lte("expiry_date", latest)
          .order("tenant_id").order("group_number").range(from, to),
        "تعذر تحميل خطوط العائلة ذات الخصم القريب",
      );
      groups.push(...tenantGroups);
    }
    for (const group of groups) {
      const lines = await readAllRows<{ customer_id: string }>(
        (from, to) => db.from("subscriptions").select("customer_id")
          .eq("tenant_id", group.tenant_id).eq("family_number", group.group_number).eq("status", "active")
          .order("customer_id").range(from, to),
        "تعذر تحميل عملاء خط العائلة",
      );
      const customerIds = [...new Set(lines.map((line) => line.customer_id))];
      if (!customerIds.length) continue;

      const activeCustomerIds = new Set<string>();
      for (let offset = 0; offset < customerIds.length; offset += 500) {
        const customerBatch = customerIds.slice(offset, offset + 500);
        const customers = await readAllRows<{ id: string }>(
          (from, to) => db.from("customers").select("id")
            .eq("tenant_id", group.tenant_id).in("id", customerBatch).neq("status", "archived")
            .order("id").range(from, to),
          "تعذر التحقق من عملاء خط العائلة",
        );
        customers.forEach((customer) => activeCustomerIds.add(customer.id));
      }

      const rows = [...activeCustomerIds].map((customerId) => ({
        tenant_id: group.tenant_id, customer_id: customerId, group_number: group.group_number,
        expiry_date: group.expiry_date, reminder_date: today, state: "pending",
        next_attempt_at: new Date().toISOString(),
      }));
      for (let offset = 0; offset < rows.length; offset += 500) {
        const batch = rows.slice(offset, offset + 500);
        const { data: inserted, error: insertError } = await db.from("family_discount_push_deliveries")
          .upsert(batch, { onConflict: "tenant_id,customer_id,group_number,expiry_date,reminder_date", ignoreDuplicates: true })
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
    .in("state", ["pending", "failed", "sending"]).lt("attempts", 12).lte("next_attempt_at", now.toISOString())
    .or("claimed_at.is.null,claimed_at.lt." + staleClaim)
    .lte("reminder_date", today).gte("reminder_date", addDays(today, -1)).limit(100);
  if (candidatesError) throw new Error("تعذر تحميل تذكيرات العملاء المعلقة: " + candidatesError.message);

  let attempted = 0, sent = 0, failed = 0;
  for (const item of candidates ?? []) {
    // Conditional state transition is the claim: concurrent cron invocations can only claim once.
    const { data: claim, error: claimError } = await db.from("family_discount_push_deliveries")
      .update({ state: "sending", claimed_at: now.toISOString(), attempts: item.attempts + 1, updated_at: now.toISOString() })
      .eq("id", item.id).in("state", ["pending", "failed", "sending"])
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
        await db.from("family_discount_push_deliveries").update({ state: "cancelled", claimed_at: null, last_error: "reminder_no_longer_applicable", updated_at: now.toISOString() }).eq("id", item.id);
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
      let acceptedByProvider = 0;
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
          } else if (response.ok) {
            acceptedByProvider++;
          }
        } catch {
          // Continue other devices; a successful provider acceptance is enough
          // to complete this customer/day delivery without resending to them.
        }
      }
      if (acceptedByProvider === 0) throw new Error("no_provider_accepted_delivery");
      await db.from("family_discount_push_deliveries").update({
        state: "sent", sent_at: new Date().toISOString(), claimed_at: null, last_error: null, updated_at: new Date().toISOString(),
      }).eq("id", item.id);
      sent++;
    } catch (error) {
      const message = error instanceof Error ? error.message : "delivery_failed";
      const attempt = item.attempts + 1;
      await db.from("family_discount_push_deliveries").update({
        state: "failed",
        next_attempt_at: retryTime(attempt),
        claimed_at: null, last_error: message.slice(0, 300), updated_at: new Date().toISOString(),
      }).eq("id", item.id);
      failed++;
    }
  }
  return { cairoDate: today, created, attempted, sent, failed };
}
