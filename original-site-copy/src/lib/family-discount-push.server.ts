import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { notifyMerchantTenantOwner } from "./push.server";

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
 * Sends the merchant a daily Push reminder for each family group whose
 * discount expires within five days. The existing merchant notification
 * pipeline handles device targeting, preferences, persistence and retries.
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

  let processed = 0;
  let failed = 0;
  for (const group of groups ?? []) {
    if (!group.tenant_id || !group.group_number || !group.expiry_date) continue;
    const daysLeft = Math.round((
      new Date(group.expiry_date + "T12:00:00.000Z").getTime()
      - new Date(today + "T12:00:00.000Z").getTime()
    ) / 86_400_000);
    if (daysLeft < 0 || daysLeft > 5) continue;

    const lineName = group.name || group.group_number;
    const title = daysLeft === 0
      ? "خصم الخط العائلي ينتهي اليوم"
      : "تذكير بقرب انتهاء خصم الخط العائلي";
    const remaining = daysLeft === 0 ? "ينتهي الخصم اليوم" : "متبقي " + daysLeft + " أيام على انتهاء الخصم";
    const body = remaining + " للخط " + lineName + ". تاريخ الانتهاء: " + group.expiry_date + ".";
    const eventId = [
      "family-discount-expiry",
      group.tenant_id,
      group.group_number,
      group.expiry_date,
      today,
    ].join(":");

    try {
      await notifyMerchantTenantOwner(
        group.tenant_id,
        "family_discount_expiry",
        title,
        body,
        "/groups",
        eventId,
      );
      processed++;
    } catch (cause) {
      failed++;
      const errorName = cause instanceof Error ? cause.name : "UnknownError";
      console.error("[Scheduled merchant family discount reminder] failed", { errorName });
    }
  }

  return { cairoDate: today, scanned: groups?.length ?? 0, processed, failed };
}
