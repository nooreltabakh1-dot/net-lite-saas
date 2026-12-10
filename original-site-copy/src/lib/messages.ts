import { cycleLabel, deadlineLabel, fillTemplate, formatDate, invoiceDaysText, packageLabel, PAYMENT_NUMBER, renewalPackageLabel, renewalDaysText, subscribedPhone, todayCairo } from "./rules";
import type { AppSettings, InvoiceWithRefs } from "./data";

export const DEFAULT_PAYMENT_TEMPLATE = [
  "🌐 *NET LITE*",
  "🧾 *فاتورة التجديد*",
  "━━━━━━━━━━━━",
  "👤 اسم العميل: {الاسم}",
  "📱 الرقم المشترك: {رقم_الاشتراك}",
  "📦 الباقة: {الباقة}",
  "💰 سعر الباقة: {المبلغ} جنيه",
  "━━━━━━━━━━━━",
  "💳 *طريقة الدفع*",
  "{أرقام_الدفع}",
  "أو محفظة إلكترونية عبر InstaPay",
  "━━━━━━━━━━━━",
  "📩 *بعد التحويل برجاء إرسال:*",
  "🧾 صورة إيصال التحويل.",
  "📱 رقم الهاتف الذي تم التحويل منه.",
  "━━━━━━━━━━━━",
  "⚠️ *تنبيه مهم*",
  "في حالة عدم السداد قبل الموعد النهائي المحدد، سيتم إزالة رقمك من الباقة.",
  "❤️ شكرًا لثقتكم في NET LITE",
].join("\n");

export function renewalInvoiceDetails(invoice: InvoiceWithRefs, fallbackName: string) {
  return {
    name: invoice.customer?.name || fallbackName,
    phone: subscribedPhone(invoice),
    package: invoice.subscription ? renewalPackageLabel(invoice.subscription) : "الإنترنت",
    amount: Number(invoice.amount),
    deadline: deadlineLabel(invoice),
    paymentNumber: PAYMENT_NUMBER,
  };
}

export function paymentMessage(settings: AppSettings | null | undefined, name: string, invoices: InvoiceWithRefs[]): string {
  // Customer and subscription fields come from each invoice; payment details come from this merchant's settings.
  const paymentNumber = settings?.payment_numbers?.trim() || "يرجى التواصل مع التاجر لتأكيد بيانات الدفع";
  return invoices.map((i) => {
    const details = renewalInvoiceDetails(i, name);
    return fillTemplate(settings?.payment_template?.trim() || DEFAULT_PAYMENT_TEMPLATE, {
      الاسم: details.name,
      المبلغ: details.amount.toLocaleString("en-US"),
      الباقة: details.package,
      "رقم_الاشتراك": details.phone || "غير مسجل",
      "أرقام_الدفع": paymentNumber,
    });
  }).join("\n\n");
}

export const DEFAULT_BOOKING_TEMPLATE = [
  "🌐 *NET LITE*",
  "✅ *تأكيد الحجز*",
  "━━━━━━━━━━━━",
  "تم تسجيل حجزك بنجاح ❤️",
  "",
  "👤 اسم العميل: {الاسم}",
  "📱 رقم الواتساب: {رقم_الواتساب}",
  "📞 الرقم المشترك: {رقم_الاشتراك}",
  "📦 الباقة المحجوزة: {الباقة}",
  "💰 سعر الباقة: {المبلغ} جنيه",
  "📅 موعد التفعيل: {موعد_التفعيل}",
  "💳 طريقة الدفع: الدفع بعد التفعيل.",
  "🧾 موعد نزول الفاتورة: {موعد_الفاتورة}",
  "━━━━━━━━━━━━",
  "🎉 *تم تأكيد حجزك بنجاح.*",
  "برجاء انتظار موعد التفعيل، وسيتم التواصل معك عند إتمام الاشتراك.",
  "_شكرًا لثقتكم في NET LITE ❤️_",
].join("\n");

export interface BookingCustomer {
  name: string;
  whatsapp_number: string;
  renewal_number?: string;
}

export interface BookingLine {
  package_name: string;
  package_type: string;
  size_gb: number | string;
  price: number | string;
  renewal_day: number;
  activation_number: string;
  line_number?: string;
}

/** Booking confirmation built from the saved customer and lines; it never confirms activation or payment. */
export function bookingMessage(customer: BookingCustomer, lines: BookingLine[], settings?: AppSettings | null): string {
  const renewalDays = lines.map((line) => line.renewal_day);
  const subscribedNumbers = lines.map((line) => (line.line_number || line.activation_number || "").trim()).filter(Boolean);
  return fillTemplate(settings?.booking_template?.trim() || DEFAULT_BOOKING_TEMPLATE, {
    الاسم: customer.name.trim(),
    "رقم_الواتساب": customer.whatsapp_number.trim() || "غير مسجل",
    "رقم_الاشتراك": subscribedNumbers.join(" / ") || customer.renewal_number?.trim() || "غير مسجل",
    الباقة: lines.map((line) => renewalPackageLabel(line)).join(" + ") || "—",
    المبلغ: lines.reduce((sum, line) => sum + Number(line.price), 0).toLocaleString("en-US"),
    "موعد_التفعيل": renewalDaysText(renewalDays),
    "موعد_الفاتورة": invoiceDaysText(renewalDays),
  });
}

export const DEFAULT_PAID_TEMPLATE = [
  "🌐 *NET LITE*",
  "🧾 *فاتورة دفع*",
  "━━━━━━━━━━━━",
  "دي تفاصيل الدفع الخاصة بحضرتك:",
  "",
  "👤 اسم العميل: {الاسم}",
  "📱 رقم الواتساب: {رقم_الواتساب}",
  "📞 رقم الاشتراك: {رقم_الاشتراك}",
  "👨‍👩‍👧 رقم العائلة: {رقم_العائلة}",
  "📦 الباقة: {الباقة}",
  "💰 المبلغ المدفوع: {المبلغ} جنيه",
  "📅 تاريخ الدفع: {تاريخ_الدفع}",
  "━━━━━━━━━━━━",
  "✅ *تم استلام المبلغ بنجاح*",
  "شكرًا لاختيارك نت لايت ❤️",
  "_ثقتكم تهمنا – NET LITE_",
].join("\n");

type PaidInvoice = Pick<InvoiceWithRefs, "amount" | "billing_period" | "due_date"> & {
  paid_at?: string | null;
  customer?: Partial<NonNullable<InvoiceWithRefs["customer"]>> | null;
  subscription?: InvoiceWithRefs["subscription"];
};

/** Payment receipt sent to the customer after the payment is confirmed. Lines whose value is empty (e.g. no family number) are dropped. */
export function paidMessage(settings: AppSettings | null | undefined, name: string, invoice: PaidInvoice): string {
  const sub = invoice.subscription;
  const vars: Record<string, string> = {
    الاسم: name,
    المبلغ: Number(invoice.amount).toLocaleString("en-US"),
    الباقة: sub ? packageLabel(sub) : "الإنترنت",
    الدورة: cycleLabel(invoice.billing_period ?? invoice.due_date),
    "أرقام_الدفع": settings?.payment_numbers || "—",
    "رقم_الواتساب": (invoice.customer?.whatsapp_number ?? "").trim(),
    "رقم_الاشتراك": (sub?.activation_number || invoice.customer?.renewal_number || "").trim(),
    "رقم_العائلة": (sub?.family_number ?? "").trim(),
    "تاريخ_الدفع": formatDate(invoice.paid_at ? todayCairo(new Date(invoice.paid_at)) : todayCairo()),
  };
  // Each merchant can customize their own receipt template; empty values fall back to the approved default.
  const tpl = (settings?.paid_template?.trim() || DEFAULT_PAID_TEMPLATE)
    .split("\n")
    .filter((line) => !Object.entries(vars).some(([k, v]) => !v && line.includes(`{${k}}`)))
    .join("\n");
  return fillTemplate(tpl, vars);
}
