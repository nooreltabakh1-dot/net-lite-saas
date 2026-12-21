import { describe, expect, it } from "vitest";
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
  nextInvoiceIssue,
  paymentDeadlineDate,
  invoiceDeadline,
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
  it("prefers the database-maintained deadline and falls back when it is absent", () => {
    const databaseDeadline = "2026-12-20T14:00:00.000Z";
    expect(invoiceDeadline({ status: "pending", due_date: "2026-11-12", deadline_at: databaseDeadline, payment_deadline_at: "2026-11-14T14:00:00Z" })).toBe(databaseDeadline);
    expect(invoiceDeadline({ status: "pending", due_date: "2026-11-12", billing_period: "2026-11-15" })).toBe("2026-11-14T14:00:00.000Z");
  });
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
