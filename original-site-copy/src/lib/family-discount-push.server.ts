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

  let created = 0;
  let attempted = 0;
  let sent = 0;
  let failed = 0;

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

      const results = await notifyMerchantTenantOwner(
        group.tenant_id,
        "family_discount_expiry",
        title,
        body,
        "/groups",
        eventId,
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
