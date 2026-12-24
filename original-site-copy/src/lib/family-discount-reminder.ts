export type ReminderMessage = { title: string; body: string };

/**
 * Builds the reminder text. It names no line and counts no lines: a merchant
 * gets one message per date per day however many lines share that date.
 */
export function buildReminderMessage(input: {
  isWe: boolean;
  daysLeft: number;
  expiryDate: string;
}): ReminderMessage {
  const daysText = input.daysLeft === 0
    ? "النهارده"
    : input.daysLeft === 1
      ? "باقي يوم واحد"
      : "باقي " + input.daysLeft + " أيام";

  if (input.isWe) {
    return {
      title: input.daysLeft === 0 ? "النهارده موعد استلام القسيمة الثانوية" : "تذكير بموعد استلام القسيمة الثانوية",
      body: input.daysLeft === 0
        ? "النهارده موعد استلام القسيمة الثانوية — " + input.expiryDate + "."
        : daysText + " على موعد استلام القسيمة الثانوية — " + input.expiryDate + ".",
    };
  }

  return {
    title: input.daysLeft === 0 ? "النهارده موعد انتهاء خصم الخط العائلي" : "تذكير بقرب انتهاء خصم الخط العائلي",
    body: input.daysLeft === 0
      ? "النهارده موعد انتهاء خصم الخط العائلي — " + input.expiryDate + "."
      : daysText + " على موعد انتهاء خصم الخط العائلي — " + input.expiryDate + ".",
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
