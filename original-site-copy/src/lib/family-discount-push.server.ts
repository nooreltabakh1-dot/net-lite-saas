import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { notifyMerchantTenantOwner } from "./push.server";
import { buildReminderMessage, reminderEventId } from "./family-discount-reminder";

const db = supabaseAdmin as unknown as { from: (table: string) => any };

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

/**
 * Sends one daily reminder to the active merchant owner for each family line
 * with an active, non-archived customer. The normal merchant Push pipeline
 * owns device targeting, preferences, persistence, deduplication and retries.
 */
export async function processFamilyDiscountPushReminders() {
  const today = cairoDate();
  const latest = addDays(today, 5);
  const { data: groups, error } = await db.from("family_groups")
    .select("tenant_id,group_number,name,expiry_date")
    .gte("expiry_date", today)
    .lte("expiry_date", latest)
    .order("tenant_id")
    .order("group_number");

  if (error) throw new Error("تعذر تحميل خطوط العائلة القريبة من انتهاء الخصم: " + error.message);

  // WE calls this date the secondary-coupon pickup date; Etisalat calls it the
  // family discount expiry. Same column, different wording per section.
  const tenantIds = [...new Set((groups ?? []).map((group: { tenant_id: string }) => group.tenant_id).filter(Boolean))];
  const weTenants = new Set<string>();
  if (tenantIds.length) {
    const { data: tenantRows, error: slugError } = await db.from("tenants").select("id,slug").in("id", tenantIds);
    if (slugError) throw new Error("تعذر تحديد أقسام الأنشطة لتذكير القسيمة الثانوية: " + slugError.message);
    for (const row of tenantRows ?? []) {
      if (String(row.slug ?? "").startsWith("we-")) weTenants.add(row.id);
    }
  }

  let created = 0;
  let attempted = 0;
  let sent = 0;
  let failed = 0;

  // One message per merchant, per date, per day: a merchant with four lines on
  // the same date gets one message that says four lines, not four messages.
  type Bucket = { tenantId: string; expiryDate: string; daysLeft: number; names: string[] };
  const buckets = new Map<string, Bucket>();

  for (const group of groups ?? []) {
    if (!group.tenant_id || !group.group_number || !group.expiry_date) continue;
    const daysLeft = Math.round((
      new Date(group.expiry_date + "T12:00:00.000Z").getTime()
      - new Date(today + "T12:00:00.000Z").getTime()
    ) / 86_400_000);
    if (daysLeft < 0 || daysLeft > 5) continue;

    try {
      const [{ data: tenant, error: tenantError }, { data: lines, error: linesError }] = await Promise.all([
        db.from("tenants").select("id,status").eq("id", group.tenant_id).eq("status", "active").maybeSingle(),
        db.from("subscriptions").select("customer_id")
          .eq("tenant_id", group.tenant_id)
          .eq("family_number", group.group_number)
          .eq("status", "active"),
      ]);
      if (tenantError) throw tenantError;
      if (linesError) throw linesError;
      if (!tenant || !lines?.length) continue;

      const customerIds = [...new Set(lines.map((line: { customer_id: string }) => line.customer_id).filter(Boolean))];
      if (!customerIds.length) continue;
      const { data: customers, error: customersError } = await db.from("customers").select("id")
        .eq("tenant_id", group.tenant_id)
        .in("id", customerIds)
        .neq("status", "archived")
        .limit(1);
      if (customersError) throw customersError;
      if (!customers?.length) continue;

      const key = group.tenant_id + "|" + group.expiry_date;
      const bucket = buckets.get(key) ?? { tenantId: group.tenant_id, expiryDate: group.expiry_date, daysLeft, names: [] };
      bucket.names.push(group.name || group.group_number);
      buckets.set(key, bucket);
    } catch (cause) {
      failed++;
      const errorName = cause instanceof Error ? cause.name : "UnknownError";
      console.error("[Scheduled merchant family discount reminder] failed", { errorName });
    }
  }

  for (const bucket of buckets.values()) {
    try {
      const isWe = weTenants.has(bucket.tenantId);
      const message = buildReminderMessage({
        isWe,
        daysLeft: bucket.daysLeft,
        expiryDate: bucket.expiryDate,
        names: bucket.names,
      });
      const eventId = reminderEventId({
        isWe,
        tenantId: bucket.tenantId,
        expiryDate: bucket.expiryDate,
        today,
      });

      const results = await notifyMerchantTenantOwner(
        bucket.tenantId,
        isWe ? "we_secondary_coupon_expiry" : "family_discount_expiry",
        message.title,
        message.body,
        "/groups",
        eventId,
        isWe
          ? { "التفاصيل": message.phrase, "عدد_الأيام": String(bucket.daysLeft), "تاريخ_الاستلام": bucket.expiryDate }
          : undefined,
        isWe ? { whatsappTemplateKey: "we_secondary_coupon_expiry" } : undefined,
      );
      created++;
      attempted += results.length;
      sent += results.reduce((total: number, result: { sent?: number }) => total + Number(result.sent ?? 0), 0);
    } catch (cause) {
      failed++;
      const errorName = cause instanceof Error ? cause.name : "UnknownError";
      console.error("[Scheduled merchant family discount reminder] failed", { errorName });
    }
  }

  return { cairoDate: today, created, attempted, sent, failed };
}
