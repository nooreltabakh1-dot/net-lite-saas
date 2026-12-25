// Pure business rules for Net Lite. Keep free of React/Supabase so they are unit-testable.

export type CycleDay = 1 | 15 | 16;
export type PackageType = "mobile" | "air";
export type PaymentState = "paid" | "pending" | "overdue" | "none";

/** Etisalat lines renew on the 1st and the 15th. */
export const ETISALAT_RENEWAL_DAYS: readonly CycleDay[] = [1, 15];
/** WE lines renew on the 1st and the 16th; every date derived from the renewal day keeps the same pattern. */
export const WE_RENEWAL_DAYS: readonly CycleDay[] = [1, 16];
export const DEFAULT_RENEWAL_DAYS: readonly CycleDay[] = ETISALAT_RENEWAL_DAYS;

/** A WE tenant is the one whose slug starts with "we-", the same signal the section theming uses. */
export function isWeTenantSlug(slug?: string | null): boolean {
  return String(slug ?? "").trim().startsWith("we-");
}

/** Renewal days of the section: [1, 16] for WE, [1, 15] for Etisalat. */
export function renewalDaysForSlug(slug?: string | null): readonly CycleDay[] {
  return isWeTenantSlug(slug) ? WE_RENEWAL_DAYS : ETISALAT_RENEWAL_DAYS;
}

/** The brand's second renewal day: 15 for Etisalat, 16 for WE. */
export function secondRenewalDay(slug?: string | null): 15 | 16 {
  return isWeTenantSlug(slug) ? 16 : 15;
}

function sortRenewalDays(days: readonly number[] = DEFAULT_RENEWAL_DAYS): number[] {
  const clean = Array.from(new Set(days.filter((d) => d === 1 || d === 15 || d === 16)));
  if (!clean.includes(1)) clean.push(1);
  return clean.sort((a, b) => a - b);
}

function secondDayOf(days: readonly number[] = DEFAULT_RENEWAL_DAYS): CycleDay {
  const sorted = sortRenewalDays(days);
  return (sorted[sorted.length - 1] ?? 15) as CycleDay;
}

function lastDayOfMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function addDays(iso: string, delta: number): string {
  const { y, m, d } = parseISO(iso);
  const next = new Date(Date.UTC(y, m - 1, d + delta));
  return isoDate(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
}

const pad = (n: number) => String(n).padStart(2, "0");

export function isoDate(y: number, m1: number, d: number): string {
  return `${y}-${pad(m1)}-${pad(d)}`;
}

export function parseISO(iso: string): { y: number; m: number; d: number } {
  const [y = 2000, m = 1, d = 1] = iso.slice(0, 10).split("-").map(Number);
  return { y, m, d };
}

/** Current timestamp rounded down to the minute for user-facing records. */
export function nowIsoMinute(now: Date = new Date()): string {
  return new Date(Math.floor(now.getTime() / 60_000) * 60_000).toISOString();
}

/** Today's date in Cairo as YYYY-MM-DD. */
export function todayCairo(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Most recent renewal cycle on or before today, for the section's renewal days. */
export function currentCycle(today: string, days: readonly number[] = DEFAULT_RENEWAL_DAYS): { date: string; day: CycleDay } {
  const { y, m, d } = parseISO(today);
  const second = secondDayOf(days);
  return d >= second ? { date: isoDate(y, m, second), day: second } : { date: isoDate(y, m, 1), day: 1 };
}

/** First renewal cycle strictly after today, for the section's renewal days. */
export function nextCycle(today: string, days: readonly number[] = DEFAULT_RENEWAL_DAYS): { date: string; day: CycleDay } {
  const { y, m, d } = parseISO(today);
  const second = secondDayOf(days);
  if (d < second) return { date: isoDate(y, m, second), day: second };
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return { date: isoDate(ny, nm, 1), day: 1 };
}

/** Cycle date for a given month (YYYY-MM) and renewal day. */
export function cycleForMonth(month: string, day: CycleDay): string {
  const [y = 2000, m = 1] = month.split("-").map(Number);
  return isoDate(y, m, day);
}

/** Invoice issue day for a renewal day: 15 -> 12th, 16 -> 13th (three days before), 1 -> 28th of the previous month. */
export function invoiceDayFor(renewalDay: number): 12 | 13 | 28 {
  if (renewalDay === 15) return 12;
  if (renewalDay === 16) return 13;
  return 28;
}

/** Date the invoice of a renewal cycle is issued: three days before a day-15/16 renewal, the 28th for a day-1 renewal. */
export function invoiceIssueDate(period: string): string {
  const { y, m, d } = parseISO(period);
  if (d === 15 || d === 16) return addDays(isoDate(y, m, d), -3);
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  return isoDate(py, pm, 28);
}

/** Next invoice day on or after today (12th, 13th or 28th) and the renewal cycle it bills. */
export function nextInvoiceIssue(today: string, days: readonly number[] = DEFAULT_RENEWAL_DAYS): { issue: string; period: string } {
  const c1 = nextCycle(today, days).date;
  const c2 = nextCycle(c1, days).date;
  for (const period of [currentCycle(today, days).date, c1, c2]) {
    const issue = invoiceIssueDate(period);
    if (issue >= today) return { issue, period };
  }
  return { issue: invoiceIssueDate(c2), period: c2 };
}

/** "يوم 16 من كل شهر" / "يوم 1 و 16 من كل شهر" for one or more renewal days. */
export function renewalDaysText(days: number[]): string {
  const u = Array.from(new Set(days.filter((d) => d === 1 || d === 15 || d === 16))).sort((a, b) => a - b);
  return u.length ? `يوم ${u.join(" و ")} من كل شهر` : "—";
}

/** Etisalat keeps the wording the family-line cards have always used. */
export const FAMILY_DISCOUNT_EXPIRY_LABEL = "معاد انتهاء الخصم";

/** WE shows the same date under the secondary-coupon wording. */
export const WE_SECONDARY_COUPON_LABEL = "موعد استلام القسيمة الثانوية";

/** Label above the family-line discount-expiry date; the date value itself is the same for both brands. */
export function familyDiscountExpiryLabel(isWe: boolean): string {
  return isWe ? WE_SECONDARY_COUPON_LABEL : FAMILY_DISCOUNT_EXPIRY_LABEL;
}

/** "يوم 13 من كل شهر" / "يوم 13 و 28 من كل شهر" — invoice days matching the renewal days. */
export function invoiceDaysText(days: number[]): string {
  const u = Array.from(new Set(days.filter((d) => d === 1 || d === 15 || d === 16).map(invoiceDayFor))).sort((a, b) => a - b);
  return u.length ? `يوم ${u.join(" و ")} من كل شهر` : "—";
}

export interface BookingAttempt {
  id: string;
  status: string;
  created_at: string;
  error?: string | null;
}

/** An unchanged booking is not sent twice; failed and stale attempts remain retryable. */
export function bookingSendBlocked(attempts: BookingAttempt[], ownId = "", now: Date = new Date()): boolean {
  return attempts.some((a) => {
    if (a.id === ownId) return false;
    if (a.status === "sent") return true;
    const sending = a.status === "sending" || a.error === "BOOKING_SENDING";
    return sending && now.getTime() - new Date(a.created_at).getTime() < 120_000;
  });
}

/**
 * Renewal period billed on an automatic invoice issue day: the 12th bills the 15th,
 * the 13th bills the 16th (WE), the 28th bills the 1st of the next month. Null on any other day.
 */
export function scheduledInvoicePeriod(today: string): string | null {
  const { y, m, d } = parseISO(today);
  if (d === 12) return isoDate(y, m, 15);
  if (d === 13) return isoDate(y, m, 16);
  if (d === 28) return isoDate(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1);
  return null;
}

export function isValidCycleDate(iso: string, days: readonly number[] = DEFAULT_RENEWAL_DAYS): boolean {
  const { d } = parseISO(iso);
  return sortRenewalDays(days).includes(d);
}

export function isDueToday(today: string, renewalDay: number): boolean {
  return parseISO(today).d === renewalDay;
}

/** Final payment date: the day before the renewal day, in the issue month. */
export function paymentDeadlineDate(issueDate: string, renewalDay: number): string {
  const { y, m } = parseISO(issueDate);
  if (renewalDay === 15 || renewalDay === 16) return isoDate(y, m, renewalDay - 1);
  return isoDate(y, m, lastDayOfMonth(y, m));
}

/** Cycle associated with an issue month and the selected line's renewal group. */
export function renewalPeriodForIssue(issueDate: string, renewalDay: number): string {
  const { y, m } = parseISO(issueDate);
  if (renewalDay === 15 || renewalDay === 16) return isoDate(y, m, renewalDay);
  return isoDate(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1);
}

/** Convert Cairo wall-clock 16:00 to an instant, including Egypt's summer time. */
export function cairoDeadline(date: string): string {
  const { y, m, d } = parseISO(date);
  const wall = Date.UTC(y, m - 1, d, 16);
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(wall));
  const get = (name: string) => Number(parts.find((p) => p.type === name)?.value ?? 0);
  const offset = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) - wall;
  return new Date(wall - offset).toISOString();
}

export type DeadlineInvoice = { status: string; due_date: string; deadline_at?: string | null; payment_deadline_at?: string | null; billing_period?: string | null; subscription?: { renewal_day: number } | null };

export function invoiceDeadline(inv: DeadlineInvoice): string {
  if (inv.deadline_at) return inv.deadline_at;
  if (inv.payment_deadline_at) return inv.payment_deadline_at;
  if (inv.billing_period) return cairoDeadline(paymentDeadlineDate(invoiceIssueDate(inv.billing_period), parseISO(inv.billing_period).d));
  if (inv.subscription) return cairoDeadline(paymentDeadlineDate(inv.due_date, inv.subscription.renewal_day));
  return cairoDeadline(inv.due_date);
}

export function deadlineLabel(inv: DeadlineInvoice): string {
  return `${formatDate(todayCairo(new Date(invoiceDeadline(inv))))} · الساعة 4:00 عصرًا (بتوقيت القاهرة)`;
}

/** Derived on every read, never a polling job or destructive customer transition. */
export function isOverdue(inv: DeadlineInvoice, now: Date | string = new Date()): boolean {
  const instant = typeof now === "string" ? new Date(now.length === 10 ? `${now}T12:00:00Z` : now) : now;
  return inv.status === "pending" && instant.getTime() > new Date(invoiceDeadline(inv)).getTime();
}

/** Overall payment state of a customer from their open (unpaid) invoices. */
export function paymentStateFor(
  openInvoices: DeadlineInvoice[],
  now: Date | string = new Date(),
  hasAnyInvoice = true,
): PaymentState {
  const pending = openInvoices.filter((i) => i.status === "pending");
  if (pending.some((i) => isOverdue(i, now))) return "overdue";
  if (pending.length) return "pending";
  return hasAnyInvoice ? "paid" : "none";
}

/** Egyptian mobile number to international digits for WhatsApp (01xxxxxxxxx -> 201xxxxxxxxx). */
export function normalizeEgyptPhone(raw: string): string {
  let p = (raw || "").replace(/[^\d]/g, "");
  if (p.startsWith("00")) p = p.slice(2);
  if (p.startsWith("01") && p.length === 11) return "2" + p;
  if (p.startsWith("1") && p.length === 10) return "20" + p;
  return p;
}

export function whatsappLink(phone: string, text?: string): string | null {
  const p = normalizeEgyptPhone(phone);
  if (p.length < 10) return null;
  return `https://wa.me/${p}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

/**
 * A link that lets the phone choose between WhatsApp and WhatsApp Business.
 *
 * The plain https link is handed to whichever WhatsApp Android treats as the
 * default, so a merchant with both apps only ever got WhatsApp Business. On
 * Android this is an intent with no package set: the phone's own chooser
 * lists both apps and the merchant picks, and if he has set a default for
 * WhatsApp the phone opens that one, which is his choice to make. When no
 * WhatsApp is installed the intent falls back to the ordinary link, so the
 * browser opens WhatsApp Web instead of doing nothing. Off Android both apps
 * share one entry point, so the ordinary link is the whole answer.
 */
export function whatsappChooserUrl(
  phone: string,
  text: string | undefined,
  userAgent: string,
  inApp = false,
): string | null {
  const p = normalizeEgyptPhone(phone);
  if (p.length < 10) return null;
  const web = `https://wa.me/${p}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
  if (!/Android/i.test(userAgent)) return web;
  const query = `phone=${p}${text ? `&text=${encodeURIComponent(text)}` : ""}`;
  // Inside the Net Lite app the page runs in a Trusted Web Activity, and Chrome
  // blocks intent:// navigations there, so the app's own scheme carries the
  // same request and the app opens the chooser itself.
  if (inApp) return `netlite://whatsapp?${query}`;
  return `intent://send?${query}#Intent;scheme=whatsapp;S.browser_fallback_url=${encodeURIComponent(web)};end`;
}

/**
 * True when the page is running inside the Net Lite Android app.
 *
 * The app opens the site as a Trusted Web Activity, which announces itself in
 * the referrer of the first page it loads. That first page remembers it for
 * the session, so later navigations inside the app are recognised too.
 */
export function isInsideNetLiteApp(referrer: string, remembered: string | null): boolean {
  return referrer.startsWith("android-app://com.netlite.app") || remembered === "1";
}

/** Replace {key} placeholders in a message template. Unknown keys stay as-is. */
export function fillTemplate(tpl: string, vars: Record<string, string | number>): string {
  return tpl.replace(/\{([^{}]+)\}/g, (m, key: string) =>
    key in vars ? String(vars[key]) : m,
  );
}

export interface GroupLine {
  activation_number: string;
  status: string; // line status
  package_type: string;
  customer_status: string;
}

/**
 * Numbers copied from a family / Emerald group: activation numbers of active
 * lines of active customers only, never WhatsApp or renewal numbers, and never Air lines.
 */
export function groupActivationNumbers(lines: GroupLine[]): string[] {
  const out: string[] = [];
  for (const l of lines) {
    const n = (l.activation_number || "").trim();
    if (!n) continue;
    if (l.status !== "active") continue;
    if (l.customer_status !== "active") continue;
    if (l.package_type === "air") continue;
    if (!out.includes(n)) out.push(n);
  }
  return out;
}

const AR_MONTHS = [
  "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
  "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
];

export function monthName(m1: number): string {
  return AR_MONTHS[m1 - 1] ?? "";
}

export function cycleLabel(iso: string | null | undefined): string {
  if (!iso) return "—";
  const { y, m, d } = parseISO(iso);
  return formatDate(iso);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const { y, m, d } = parseISO(iso);
  return `${y}/${pad(m)}/${pad(d)}`;
}

export function formatDateTime(ts: string | null | undefined): string {
  if (!ts) return "—";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h12",
  }).formatToParts(new Date(ts));
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "00";
  const period = part("dayPeriod").toLowerCase() === "am" ? "صباحًا" : "مساءً";
  return `${part("year")}/${part("month")}/${part("day")} - ${part("hour")}:${part("minute")} ${period}`;
}

export function money(n: number | string | null | undefined): string {
  const v = Number(n ?? 0);
  return `${v.toLocaleString("en-US", { maximumFractionDigits: 2 })} جنيه`;
}

export function packageLabel(p: { package_name?: string; name?: string; size_gb: number | string; package_type?: string; type?: string }): string {
  const name = p.package_name ?? p.name ?? "";
  const size = Number(p.size_gb);
  const type = p.package_type ?? p.type;
  const base = name && name !== String(size) ? name : type === "air" ? "Air" : "باقة";
  return size ? `${base} ${size} جيجا` : base;
}

/** Renewal invoices never display minute allowances embedded in old package names. */
export function renewalPackageLabel(p: Parameters<typeof packageLabel>[0]): string {
  const name = (p.package_name ?? p.name ?? "")
    .replace(/\s*[+،,|\-]?\s*[\d٠-٩,.]+\s*(?:دقيقة|دقائق|دقايق|minutes?|mins?)/gi, "")
    .replace(/\s*[+،,|\-]?\s*[\d٠-٩,.]+\s*(?:جيجابايت|جيجا|GB)/gi, "")
    .replace(/^[+،,|\s-]+|[+،,|\s-]+$/g, "");
  return packageLabel({ ...p, package_name: name });
}

export function subscribedPhone(inv: { subscription?: { activation_number: string; line_number?: string } | null; customer?: { renewal_number: string } | null }): string {
  return (inv.subscription?.line_number || inv.subscription?.activation_number || inv.customer?.renewal_number || "").trim();
}
