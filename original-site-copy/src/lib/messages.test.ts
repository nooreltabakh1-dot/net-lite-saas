import { describe, expect, it } from "vitest";
import { bookingMessage, paidMessage, paymentMessage, renewalInvoiceDetails } from "./messages";
import type { InvoiceWithRefs } from "./data";

const sub = { id: "s", package_name: "", package_type: "mobile", size_gb: 50, renewal_day: 15, activation_number: "01122223333", label: "", family_number: "01255556666" };

describe("booking confirmation message", () => {
  const customer = { name: "أحمد محمد", whatsapp_number: "01011112222", renewal_number: "01200000000" };
  const line = { package_name: "العيلة + 2600 دقيقة", package_type: "mobile", size_gb: 50, price: 330, renewal_day: 1, activation_number: "01033334444", line_number: "01122223333" };

  it("uses the customer's real data and maps renewal day 1 to activation day 1 and invoice day 28", () => {
    const text = bookingMessage(customer, [line], { booking_template: "تاجر: {الاسم}\nرقم الواتساب: {رقم_الواتساب}\nالرقم المشترك: {رقم_الاشتراك}\nالباقة المحجوزة: {الباقة}\nسعر الباقة: {المبلغ} جنيه\nموعد التفعيل: {موعد_التفعيل}\nموعد نزول الفاتورة: {موعد_الفاتورة}" } as never);
    expect(text).toContain("تاجر: أحمد محمد");
    expect(text).toContain("رقم الواتساب: 01011112222");
    expect(text).toContain("الرقم المشترك: 01122223333");
    expect(text).toContain("الباقة المحجوزة: العيلة 50 جيجا");
    expect(text).toContain("سعر الباقة: 330 جنيه");
    expect(text).toContain("موعد التفعيل: يوم 1 من كل شهر");
    expect(text).toContain("موعد نزول الفاتورة: يوم 28 من كل شهر");
    expect(text).not.toContain("2600");
  });

  it("maps renewal day 15 to activation day 15 and invoice day 12 without fixed package data", () => {
    const text = bookingMessage({ name: "منى", whatsapp_number: "01299998888" }, [{ ...line, package_name: "سوبر", size_gb: 100, price: 500, renewal_day: 15, line_number: "01077778888" }]);
    expect(text).toContain("اسم العميل: منى");
    expect(text).toContain("الباقة المحجوزة: سوبر 100 جيجا");
    expect(text).toContain("سعر الباقة: 500 جنيه");
    expect(text).toContain("موعد التفعيل: يوم 15 من كل شهر");
    expect(text).toContain("موعد نزول الفاتورة: يوم 12 من كل شهر");
  });

  it("states payment after activation and never claims the package is already active", () => {
    const text = bookingMessage(customer, [line]);
    expect(text).toContain("طريقة الدفع: الدفع بعد التفعيل.");
    expect(text).toContain("برجاء انتظار موعد التفعيل");
    expect(text).not.toContain("تم تفعيل الباقة");
  });
});

describe("payment receipt message", () => {
  it("lists customer, numbers, package, paid amount and payment date", () => {
    const text = paidMessage(null, "أحمد محمد", {
      amount: 500,
      billing_period: "2026-12-15",
      due_date: "2026-12-12",
      paid_at: "2026-11-22T10:00:00Z",
      customer: { whatsapp_number: "01011112222", renewal_number: "" },
      subscription: sub,
    });
    expect(text).toContain("فاتورة دفع");
    expect(text).toContain("اسم العميل: أحمد محمد");
    expect(text).toContain("رقم الواتساب: 01011112222");
    expect(text).toContain("رقم الاشتراك: 01122223333");
    expect(text).toContain("رقم العائلة: 01255556666");
    expect(text).toContain("الباقة: باقة 50 جيجا");
    expect(text).toContain("المبلغ المدفوع: 500 جنيه");
    expect(text).toContain("تاريخ الدفع: 2026/11/22");
    expect(text).toContain("تم استلام المبلغ بنجاح");
  });

  it("uses each merchant editable receipt template", () => {
    const text = paidMessage({ paid_template: "إيصال خاص بـ {الاسم} - {المبلغ} جنيه" } as never, "أحمد محمد", {
      amount: 500,
      billing_period: "2026-12-15",
      due_date: "2026-12-12",
      paid_at: "2026-11-22T10:00:00Z",
      customer: { whatsapp_number: "01011112222", renewal_number: "" },
      subscription: sub,
    });
    expect(text).toBe("إيصال خاص بـ أحمد محمد - 500 جنيه");
  });

  it("drops the family line when the customer has no family number", () => {
    const text = paidMessage(null, "منى", {
      amount: 300,
      billing_period: null,
      due_date: "2026-11-28",
      paid_at: "2026-11-22T10:00:00Z",
      customer: { whatsapp_number: "01011112222", renewal_number: "" },
      subscription: { ...sub, family_number: "" },
    });
    expect(text).not.toContain("رقم العائلة");
    expect(text).not.toContain("{");
  });
});

describe("individual renewal invoice data", () => {
  const invoice: InvoiceWithRefs = {
    id: "invoice-1", customer_id: "customer-1", subscription_id: "s", invoice_number: "NL-1",
    amount: 330, billing_period: "2026-11-15", invoice_date: "2026-11-12", due_date: "2026-11-12",
    payment_deadline_at: "2026-11-14T14:00:00Z", status: "pending", paid_at: null, payment_notes: "",
    transfer_from: "", image_path: null, image_url: null, payment_request_sent_at: null, reminder_sent_at: null,
    legacy_id: null, created_at: "2026-11-12T10:00:00Z", updated_at: "2026-11-12T10:00:00Z",
    customer: { id: "customer-1", name: "منى", whatsapp_number: "01011112222", renewal_number: "01211112222", status: "active", is_vip: false },
    subscription: { ...sub, line_number: "01199998888", package_name: "العيلة 2600 دقيقة" },
  };
  it("uses the approved renewal payment template with each customer's invoice data and merchant payment number", () => {
    const text = paymentMessage({ payment_numbers: "01112722809" } as never, "fallback", [invoice]);
    expect(text).toContain("🌐 *NET LITE*");
    expect(text).toContain("🧾 *فاتورة التجديد*");
    expect(text).toContain("اسم العميل: منى");
    expect(text).toContain("الرقم المشترك: 01199998888");
    expect(text).toContain("الباقة: العيلة 50 جيجا");
    expect(text).toContain("سعر الباقة: 330 جنيه");
    expect(text).toContain("01112722809");
    expect(text).toContain("أو محفظة إلكترونية Insta Pay");
    expect(text).toContain("صورة إيصال التحويل");
    expect(text).toContain("رقم الهاتف الذي تم التحويل منه");
    expect(text).toContain("سيتم إزالة رقمك من الباقة");
    expect(text).not.toContain("{");
  });
  it("projects the actual customer, subscribed phone, GB-only package and invoice amount", () => {
    const details = renewalInvoiceDetails(invoice, "fallback");
    expect(details.name).toBe("منى");
    expect(details.phone).toBe("01199998888");
    expect(details.amount).toBe(330);
    expect(details.package).toBe("العيلة 50 جيجا");
    // The payment number is the merchant's own setting, never a built-in default.
    expect(details.paymentNumber).toBe("");
  });
  it("keeps each customer's amount and deadline separate across different renewal groups", () => {
    const second = { ...invoice, amount: 550, billing_period: "2026-12-01", payment_deadline_at: "2026-11-30T14:00:00Z", customer: { ...invoice.customer, id: "customer-2", name: "سلمى", whatsapp_number: "", renewal_number: "", status: "active", is_vip: false }, subscription: { ...sub, activation_number: "01177776666", renewal_day: 1 } };
    const one = renewalInvoiceDetails(invoice, "fallback");
    const two = renewalInvoiceDetails(second, "fallback");
    expect(two.name).toBe("سلمى");
    expect(two.phone).toBe("01177776666");
    expect(two.amount).toBe(550);
    expect(one.deadline).toBe("2026/11/14 · الساعة 4:00 عصرًا (بتوقيت القاهرة)");
    expect(two.deadline).toBe("2026/11/30 · الساعة 4:00 عصرًا (بتوقيت القاهرة)");
  });
});
