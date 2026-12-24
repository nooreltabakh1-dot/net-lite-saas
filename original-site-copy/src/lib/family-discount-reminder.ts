export type ReminderMessage = { title: string; body: string; phrase: string };

/**
 * Builds the reminder text. One line is named; several lines on the same date
 * are counted, so a merchant with four lines gets one message, not four.
 */
export function buildReminderMessage(input: {
  isWe: boolean;
  daysLeft: number;
  expiryDate: string;
  names: string[];
}): ReminderMessage {
  const count = input.names.length;
  const subject = count === 1 ? "للخط " + input.names[0] : "لـ " + count + " خطوط";
  const daysText = input.daysLeft === 0 ? "النهارده" : input.daysLeft === 1 ? "باقي يوم واحد" : "باقي " + input.daysLeft + " أيام";

  if (input.isWe) {
    return {
      title: input.daysLeft === 0 ? "النهارده موعد استلام القسيمة الثانوية" : "تذكير بموعد استلام القسيمة الثانوية",
      body: input.daysLeft === 0
        ? "النهارده موعد استلام القسيمة الثانوية " + subject + " — " + input.expiryDate + "."
        : daysText + " على موعد استلام القسيمة الثانوية " + subject + " — " + input.expiryDate + ".",
      phrase: subject,
    };
  }

  return {
    title: input.daysLeft === 0 ? "خصم الخط العائلي ينتهي اليوم" : "تذكير بقرب انتهاء خصم الخط العائلي",
    body: (input.daysLeft === 0 ? "ينتهي الخصم اليوم" : "متبقي " + input.daysLeft + " أيام على انتهاء الخصم")
      + " " + subject + ". تاريخ الانتهاء: " + input.expiryDate + ".",
    phrase: subject,
  };
}

/** One reminder per merchant, per reminder kind, per date, per day. */
export function reminderEventId(input: {
  isWe: boolean;
  tenantId: string;
  expiryDate: string;
  today: string;
}): string {
  return [
    input.isWe ? "we-secondary-coupon" : "family-discount-expiry",
    input.tenantId,
    input.expiryDate,
    input.today,
  ].join(":");
}
