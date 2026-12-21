import { describe, expect, it } from "vitest";
import { ETISALAT_RENEWAL_DAYS, WE_RENEWAL_DAYS, isWeTenantSlug, renewalDaysForSlug, scheduledInvoicePeriod, secondRenewalDay } from "./rules";
import {
  currentCycle,
  nextCycle,
  groupActivationNumbers,
  normalizeEgyptPhone,
  paymentStateFor,
  isOverdue,
  fillTemplate,
  isValidCycleDate,
  invoiceDayFor,
  invoiceIssueDate,
  renewalDaysText,
  familyDiscountExpiryLabel,
  FAMILY_DISCOUNT_EXPIRY_LABEL,
  WE_SECONDARY_COUPON_LABEL,
  nextInvoiceIssue,
  paymentDeadlineDate,
  cairoDeadline,
  renewalPackageLabel,
  renewalPeriodForIssue,
  subscribedPhone,
  invoiceDaysText,
  bookingSendBlocked,
  formatDate,
  formatDateTime,
  nowIsoMinute,
} from "./rules";

describe("renewal cycles (day 1 and 15)", () => {
  it("before the 15th the current cycle is the 1st and next is the 15th", () => {
    expect(currentCycle("2026-11-10")).toEqual({ date: "2026-11-01", day: 1 });
    expect(nextCycle("2026-11-10")).toEqual({ date: "2026-11-15", day: 15 });
  });
  it("from the 15th the current cycle is the 15th and next is the 1st of next month", () => {
    expect(currentCycle("2026-11-15")).toEqual({ date: "2026-11-15", day: 15 });
    expect(nextCycle("2026-12-20")).toEqual({ date: "2027-01-01", day: 1 });
  });
  it("only day 1 and day 15 are valid cycle dates", () => {
    expect(isValidCycleDate("2026-11-01")).toBe(true);
    expect(isValidCycleDate("2026-11-15")).toBe(true);
    expect(isValidCycleDate("2026-11-12")).toBe(false);
  });
});

describe("invoice issue days (12 and 28) are separate from renewal days (1 and 15)", () => {
  it("renewal on the 15th is invoiced on the 12th of the same month", () => {
    expect(invoiceDayFor(15)).toBe(12);
    expect(invoiceIssueDate("2026-11-15")).toBe("2026-11-12");
  });
  it("renewal on the 1st is invoiced on the 28th of the previous month", () => {
    expect(invoiceDayFor(1)).toBe(28);
    expect(invoiceIssueDate("2026-12-01")).toBe("2026-11-28");
    expect(invoiceIssueDate("2027-01-01")).toBe("2026-12-28");
  });
  it("finds the next invoice day (12th or 28th) from today", () => {
    expect(nextInvoiceIssue("2026-11-10")).toEqual({ issue: "2026-11-12", period: "2026-11-15" });
    expect(nextInvoiceIssue("2026-11-19")).toEqual({ issue: "2026-11-28", period: "2026-12-01" });
    expect(nextInvoiceIssue("2026-11-28")).toEqual({ issue: "2026-11-28", period: "2026-12-01" });
    expect(nextInvoiceIssue("2026-11-29")).toEqual({ issue: "2026-12-12", period: "2026-12-15" });
  });
  it("describes the chosen renewal day for the booking message", () => {
    expect(renewalDaysText([15])).toBe("يوم 15 من كل شهر");
    expect(renewalDaysText([15, 1, 1])).toBe("يوم 1 و 15 من كل شهر");
  });
});

describe("booking send deduplication", () => {
  const now = new Date("2026-12-02T01:00:00Z");
  it("blocks an unchanged booking already sent or currently sending", () => {
    expect(bookingSendBlocked([{ id: "old", status: "sent", created_at: "2026-12-01T01:00:00Z" }], "new", now)).toBe(true);
    expect(bookingSendBlocked([{ id: "other", status: "sending", created_at: "2026-12-02T00:59:30Z" }], "new", now)).toBe(true);
    expect(bookingSendBlocked([{ id: "other", status: "failed", error: "BOOKING_SENDING", created_at: "2026-12-02T00:59:30Z" }], "new", now)).toBe(true);
  });
  it("allows manual retry after failure or a stale interrupted attempt", () => {
    expect(bookingSendBlocked([{ id: "old", status: "failed", created_at: "2026-12-02T00:59:30Z" }], "new", now)).toBe(false);
    expect(bookingSendBlocked([{ id: "old", status: "sending", created_at: "2026-12-02T00:50:00Z" }], "new", now)).toBe(false);
    expect(bookingSendBlocked([{ id: "old", status: "failed", error: "BOOKING_SENDING", created_at: "2026-12-02T00:50:00Z" }], "new", now)).toBe(false);
  });
  it("does not treat the current attempt as its own duplicate", () => {
    expect(bookingSendBlocked([{ id: "own", status: "sending", created_at: "2026-12-02T01:00:00Z" }], "own", now)).toBe(false);
  });
  it("writes invoice day 12 or 28 explicitly in booking messages", () => {
    expect(invoiceDaysText([15])).toBe("يوم 12 من كل شهر");
    expect(invoiceDaysText([1])).toBe("يوم 28 من كل شهر");
  });
});

describe("family group copy", () => {
  it("copies only active activation numbers and skips Air lines", () => {
    const nums = groupActivationNumbers([
      { activation_number: "01111111111", status: "active", package_type: "mobile", customer_status: "active" },
      { activation_number: "01222222222", status: "active", package_type: "air", customer_status: "active" },
      { activation_number: "01333333333", status: "archived", package_type: "mobile", customer_status: "active" },
      { activation_number: "01444444444", status: "active", package_type: "mobile", customer_status: "archived" },
      { activation_number: "01555555555", status: "active", package_type: "mobile", customer_status: "reserved" },
      { activation_number: "", status: "active", package_type: "mobile", customer_status: "active" },
      { activation_number: "01111111111", status: "active", package_type: "mobile", customer_status: "active" },
    ]);
    expect(nums).toEqual(["01111111111"]);
  });
});

describe("payment state", () => {
  const invoice = { status: "pending", due_date: "2026-11-12", billing_period: "2026-11-15" };
  it("group 12 has until the 14th at 16:00 Cairo, and only after that is overdue", () => {
    expect(paymentDeadlineDate("2026-11-12", 15)).toBe("2026-11-14");
    expect(cairoDeadline("2026-11-14")).toBe("2026-11-14T14:00:00.000Z");
    expect(isOverdue(invoice, "2026-11-14T13:59:59Z")).toBe(false);
    expect(isOverdue(invoice, "2026-11-14T14:00:00Z")).toBe(false);
    expect(isOverdue(invoice, "2026-11-14T14:00:00.001Z")).toBe(true);
    expect(paymentStateFor([invoice], "2026-11-14T14:00:00.000Z")).toBe("pending");
    expect(paymentStateFor([invoice], "2026-11-14T14:00:00.001Z")).toBe("overdue");
  });
  it("group 28 has until the last day of the issue month at 16:00 Cairo", () => {
    const end = { status: "pending", due_date: "2026-11-28", billing_period: "2026-12-01" };
    expect(paymentDeadlineDate("2026-11-28", 1)).toBe("2026-11-30");
    expect(isOverdue(end, "2026-11-30T14:00:00Z")).toBe(false);
    expect(isOverdue(end, "2026-11-30T14:00:01Z")).toBe(true);
    expect(paymentDeadlineDate("2026-12-28", 1)).toBe("2026-12-31");
    expect(paymentDeadlineDate("2027-02-28", 1)).toBe("2027-02-28");
    expect(paymentDeadlineDate("2028-02-28", 1)).toBe("2028-02-29");
  });
  it("keeps 16:00 Cairo during summer time", () => {
    expect(cairoDeadline("2026-07-14")).toBe("2026-07-14T13:00:00.000Z");
  });
  it("uses the recorded invoice deadline even if the subscription later changes groups", () => {
    const recorded = { ...invoice, payment_deadline_at: "2026-11-30T14:00:00Z", subscription: { renewal_day: 15 } };
    expect(isOverdue(recorded, "2026-11-15T14:00:00Z")).toBe(false);
  });
  it("is paid only after a recorded payment; receipt attachment alone leaves it pending", () => {
    expect(paymentStateFor([invoice], "2026-11-12T14:00:00Z")).toBe("pending");
    expect(paymentStateFor([invoice], "2026-11-14T14:00:01Z")).toBe("overdue");
    expect(isOverdue({ ...invoice, status: "paid" }, "2026-11-15T14:00:00Z")).toBe(false);
    expect(paymentStateFor([{ ...invoice, status: "paid" }], "2026-11-15T14:00:00Z")).toBe("paid");
  });
  it("distinguishes customers with no invoice history from customers with paid history", () => {
    expect(paymentStateFor([], "2026-11-15T14:00:00Z", false)).toBe("none");
    expect(paymentStateFor([{ ...invoice, status: "paid" }], "2026-11-15T14:00:00Z", true)).toBe("paid");
  });
  it("keeps an unpaid invoice visible when a customer also has paid invoices", () => {
    expect(paymentStateFor([
      { ...invoice, status: "paid" },
      { ...invoice, status: "pending" },
    ], "2026-11-12T14:00:00Z", true)).toBe("pending");
  });
  it("infers distinct renewal periods for the two issue groups", () => {
    expect(renewalPeriodForIssue("2026-11-12", 15)).toBe("2026-11-15");
    expect(renewalPeriodForIssue("2026-11-28", 1)).toBe("2026-12-01");
    expect(renewalPeriodForIssue("2026-12-28", 1)).toBe("2027-01-01");
  });
  it("shows package GB but never embedded minute allowances", () => {
    expect(renewalPackageLabel({ package_name: "العيلة + 2600 دقيقة + 50 جيجا", size_gb: 50 })).toBe("العيلة 50 جيجا");
  });
  it("uses the subscribed line number, never the WhatsApp contact", () => {
    expect(subscribedPhone({ subscription: { line_number: "01111111111", activation_number: "" }, customer: { renewal_number: "01222222222" } })).toBe("01111111111");
    expect(subscribedPhone({ subscription: { activation_number: "01033333333" }, customer: { renewal_number: "01222222222" } })).toBe("01033333333");
  });
});

describe("whatsapp", () => {
  it("converts Egyptian numbers to international format", () => {
    expect(normalizeEgyptPhone("01112722809")).toBe("201112722809");
    expect(normalizeEgyptPhone("+20 111 272 2809")).toBe("201112722809");
  });
  it("fills message placeholders", () => {
    expect(fillTemplate("مرحبًا {الاسم} مبلغ {المبلغ}", { الاسم: "أحمد", المبلغ: 330 })).toBe("مرحبًا أحمد مبلغ 330");
  });
});


describe("date and timestamp formatting", () => {
  it("formats dates as YYYY/MM/DD", () => {
    expect(formatDate("2026-12-15")).toBe("2026/12/15");
  });
  it("formats Cairo date-times in 12-hour Arabic periods without seconds", () => {
    expect(formatDateTime("2026-12-15T12:35:47.000Z")).toBe("2026/12/15 - 02:35 مساءً");
    expect(formatDateTime("2026-12-15T06:15:47.000Z")).toBe("2026/12/15 - 08:15 صباحًا");
  });
  it("formats noon and midnight using 12-hour clock conventions", () => {
    expect(formatDateTime("2026-12-15T10:00:00.000Z")).toBe("2026/12/15 - 12:00 مساءً");
    expect(formatDateTime("2026-12-14T22:00:00.000Z")).toBe("2026/12/15 - 12:00 صباحًا");
  });
  it("rounds saved timestamps down to the minute", () => {
    expect(nowIsoMinute(new Date("2026-12-15T12:35:47.987Z"))).toBe("2026-12-15T12:35:00.000Z");
  });
});

describe("WE renews on day 1 and 16 while Etisalat keeps day 1 and 15", () => {
  const WE = WE_RENEWAL_DAYS;
  const ET = ETISALAT_RENEWAL_DAYS;
  it("identifies the brand from the tenant slug, the same signal the section theming uses", () => {
    expect(isWeTenantSlug("we-714da0989f024d42858af451dac8cdc2")).toBe(true);
    expect(isWeTenantSlug("application-4235834f-1082-40b0-889c-e4e209511d0a")).toBe(false);
    expect(isWeTenantSlug(null)).toBe(false);
    expect(renewalDaysForSlug("we-abc")).toEqual([1, 16]);
    expect(renewalDaysForSlug("net-lite")).toEqual([1, 15]);
    expect(secondRenewalDay("we-abc")).toBe(16);
    expect(secondRenewalDay("application-4235834f")).toBe(15);
  });
  it("keeps every Etisalat date exactly where it was", () => {
    expect(currentCycle("2026-11-14", ET)).toEqual({ date: "2026-11-01", day: 1 });
    expect(currentCycle("2026-11-15", ET)).toEqual({ date: "2026-11-15", day: 15 });
    expect(nextCycle("2026-11-14", ET)).toEqual({ date: "2026-11-15", day: 15 });
    expect(nextCycle("2026-11-15", ET)).toEqual({ date: "2026-12-01", day: 1 });
    expect(invoiceDayFor(15)).toBe(12);
    expect(invoiceIssueDate("2026-11-15")).toBe("2026-11-12");
    expect(paymentDeadlineDate("2026-11-12", 15)).toBe("2026-11-14");
    expect(renewalPeriodForIssue("2026-11-12", 15)).toBe("2026-11-15");
    expect(renewalDaysText([1, 15])).toBe("يوم 1 و 15 من كل شهر");
    expect(invoiceDaysText([1, 15])).toBe("يوم 12 و 28 من كل شهر");
    expect(isValidCycleDate("2026-11-16", ET)).toBe(false);
  });
  it("moves the WE boundary from the 15th to the 16th", () => {
    expect(currentCycle("2026-11-15", WE)).toEqual({ date: "2026-11-01", day: 1 });
    expect(nextCycle("2026-11-15", WE)).toEqual({ date: "2026-11-16", day: 16 });
    expect(currentCycle("2026-11-16", WE)).toEqual({ date: "2026-11-16", day: 16 });
    expect(nextCycle("2026-11-16", WE)).toEqual({ date: "2026-12-01", day: 1 });
    expect(currentCycle("2027-01-01", WE)).toEqual({ date: "2027-01-01", day: 1 });
    expect(nextCycle("2026-12-31", WE)).toEqual({ date: "2027-01-01", day: 1 });
    expect(isValidCycleDate("2026-11-16", WE)).toBe(true);
    expect(isValidCycleDate("2026-11-15", WE)).toBe(false);
  });
  it("issues a day-16 invoice on the 13th and falls due on the 15th at 4 PM Cairo", () => {
    expect(invoiceDayFor(16)).toBe(13);
    expect(invoiceIssueDate("2027-01-16")).toBe("2027-01-13");
    expect(paymentDeadlineDate("2027-01-13", 16)).toBe("2027-01-15");
    expect(renewalPeriodForIssue("2027-01-13", 16)).toBe("2027-01-16");
    expect(cairoDeadline("2027-01-15")).toBe("2027-01-15T14:00:00.000Z");
  });
  it("holds at a month end, in February and across a leap February for both brands", () => {
    expect(invoiceIssueDate("2027-02-01")).toBe("2027-01-28");
    expect(paymentDeadlineDate("2027-01-28", 1)).toBe("2027-01-31");
    expect(invoiceIssueDate("2027-03-01")).toBe("2027-02-28");
    expect(paymentDeadlineDate("2027-02-28", 1)).toBe("2027-02-28");
    expect(invoiceIssueDate("2027-02-16")).toBe("2027-02-13");
    expect(paymentDeadlineDate("2027-02-13", 16)).toBe("2027-02-15");
    expect(invoiceIssueDate("2027-02-15")).toBe("2027-02-12");
    expect(paymentDeadlineDate("2027-02-12", 15)).toBe("2027-02-14");
    expect(invoiceIssueDate("2028-03-01")).toBe("2028-02-28");
    expect(paymentDeadlineDate("2028-02-28", 1)).toBe("2028-02-29");
    expect(invoiceIssueDate("2027-01-01")).toBe("2026-12-28");
    expect(paymentDeadlineDate("2026-12-28", 1)).toBe("2026-12-31");
    expect(invoiceIssueDate("2026-12-16")).toBe("2026-12-13");
    expect(paymentDeadlineDate("2026-12-13", 16)).toBe("2026-12-15");
  });
  it("lands a day-16 deadline at 4 PM Cairo on both sides of the DST change", () => {
    const wallClock = (iso) => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
    const cairoDate = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date(iso));
    const utcHours = new Set();
    for (const period of ["2027-03-16", "2027-04-16", "2027-05-16", "2027-09-16", "2027-10-16", "2027-11-16", "2027-12-16", "2028-01-16", "2027-04-01", "2027-11-01"]) {
      const deadlineDate = paymentDeadlineDate(invoiceIssueDate(period), Number(period.slice(8, 10)));
      const instant = cairoDeadline(deadlineDate);
      expect(wallClock(instant)).toBe("16:00");
      expect(cairoDate(instant)).toBe(deadlineDate);
      utcHours.add(instant.slice(11, 16));
    }
    expect(utcHours.size).toBe(2);
  });
  it("labels and validates only the brand own days", () => {
    expect(renewalDaysText([16])).toBe("يوم 16 من كل شهر");
    expect(renewalDaysText([1, 16])).toBe("يوم 1 و 16 من كل شهر");
    expect(invoiceDaysText([16])).toBe("يوم 13 من كل شهر");
    expect(invoiceDaysText([1, 16])).toBe("يوم 13 و 28 من كل شهر");
    expect(invoiceDayFor(1)).toBe(28);
    expect(isValidCycleDate("2026-11-01", WE)).toBe(true);
    expect(isValidCycleDate("2026-11-15", WE)).toBe(false);
  });
  it("bills the right cycle on each automatic issue day", () => {
    expect(scheduledInvoicePeriod("2026-12-12")).toBe("2026-12-15");
    expect(scheduledInvoicePeriod("2026-12-13")).toBe("2026-12-16");
    expect(scheduledInvoicePeriod("2026-12-28")).toBe("2027-01-01");
    expect(scheduledInvoicePeriod("2026-12-14")).toBeNull();
    expect(scheduledInvoicePeriod("2026-12-16")).toBeNull();
  });
  it("shows the WE secondary-coupon wording only for WE", () => {
    expect(familyDiscountExpiryLabel(true)).toBe("موعد استلام القسيمة الثانوية");
    expect(familyDiscountExpiryLabel(false)).toBe("معاد انتهاء الخصم");
    expect(WE_SECONDARY_COUPON_LABEL).not.toBe(FAMILY_DISCOUNT_EXPIRY_LABEL);
  });

  it("picks the next invoice day for each brand", () => {
    expect(nextInvoiceIssue("2026-11-13", WE)).toEqual({ issue: "2026-11-13", period: "2026-11-16" });
    expect(nextInvoiceIssue("2026-11-14", WE)).toEqual({ issue: "2026-11-28", period: "2026-12-01" });
    expect(nextInvoiceIssue("2026-11-12", ET)).toEqual({ issue: "2026-11-12", period: "2026-11-15" });
    expect(nextInvoiceIssue("2026-11-13", ET)).toEqual({ issue: "2026-11-28", period: "2026-12-01" });
  });
});
