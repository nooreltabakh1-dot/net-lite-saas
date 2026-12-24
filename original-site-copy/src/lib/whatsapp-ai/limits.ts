/**
 * The bot's guard rails, kept pure so they are testable without a database.
 *
 * None of these is a usage quota. The merchant's volume is never limited: the
 * numbers below are runaway-loop breakers, set far above any real conversation
 * so the only thing they can stop is the bot answering itself or a delivery
 * storm replaying the same traffic. They live in the `whatsapp_ai_limits` row
 * so the owner can raise them without a deploy.
 */

/** The bot returns to a customer this long after the merchant last wrote. */
export const HANDOVER_MINUTES = 15;

/** Cairo is the business day the rest of the app uses for deadlines. */
export const BUSINESS_TIME_ZONE = "Africa/Cairo";

export type AiLimits = {
  dailyReplyLimit: number;
  customerBurstLimit: number;
  customerBurstWindowMinutes: number;
};

/**
 * 2000 replies a day is roughly a hundred times a busy merchant's day and ten
 * times the whole platform's own estimate for 100 merchants, so a real
 * business cannot reach it; a loop of two bots answering each other can.
 */
export const DEFAULT_LIMITS: AiLimits = {
  dailyReplyLimit: 2000,
  customerBurstLimit: 12,
  customerBurstWindowMinutes: 10,
};

export function handoverExpiry(from: Date = new Date()): Date {
  return new Date(from.getTime() + HANDOVER_MINUTES * 60_000);
}

/** True while the merchant is still handling this customer. */
export function handoverActive(pausedUntil: string | null | undefined, now: Date = new Date()): boolean {
  if (!pausedUntil) return false;
  const until = Date.parse(pausedUntil);
  return Number.isFinite(until) && until > now.getTime();
}

/**
 * Reads the platform row, falling back to the defaults if it is missing or
 * unreadable, so a configuration problem can never silently disable a breaker.
 */
export function readLimits(row: Record<string, unknown> | null | undefined): AiLimits {
  const number = (value: unknown, fallback: number) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
  };
  return {
    dailyReplyLimit: number(row?.["daily_reply_limit"], DEFAULT_LIMITS.dailyReplyLimit),
    customerBurstLimit: number(row?.["customer_burst_limit"], DEFAULT_LIMITS.customerBurstLimit),
    customerBurstWindowMinutes: number(
      row?.["customer_burst_window_minutes"],
      DEFAULT_LIMITS.customerBurstWindowMinutes,
    ),
  };
}

export function dailyLimitReached(repliesToday: number, limits: AiLimits): boolean {
  return repliesToday >= limits.dailyReplyLimit;
}

export function customerBurstReached(repliesToCustomer: number, limits: AiLimits): boolean {
  return repliesToCustomer >= limits.customerBurstLimit;
}

/** Start of the current Cairo day, as the instant the daily breaker counts from. */
export function startOfBusinessDay(now: Date = new Date()): Date {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return new Date(`${get("year")}-${get("month")}-${get("day")}T00:00:00+02:00`);
}

export function burstWindowStart(limits: AiLimits, now: Date = new Date()): Date {
  return new Date(now.getTime() - limits.customerBurstWindowMinutes * 60_000);
}
