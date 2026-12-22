import type { AppSettings, InvoiceWithRefs } from "@/lib/data";
import { cycleLabel, deadlineLabel, formatDate, formatDateTime, invoiceDayFor, money, renewalPackageLabel, subscribedPhone } from "@/lib/rules";

/** Customer-facing paid invoice: only essential merchant identity fields plus invoice facts. */
export function RenewalInvoice({ invoice, overdue, settings }: { invoice: InvoiceWithRefs; overdue: boolean; settings: AppSettings | null }) {
  const paid = invoice.status === "paid";
  const phone = subscribedPhone(invoice);
  const group = invoice.billing_period ? invoiceDayFor(Number(invoice.billing_period.slice(8, 10))) : invoice.subscription ? invoiceDayFor(invoice.subscription.renewal_day) : null;
  const businessName = settings?.business_name?.trim();
  const businessPhone = settings?.business_phone?.trim();
  const invoiceFooter = settings?.invoice_footer?.trim();
  // The merchant owns this. With no number set the payment block is left out entirely
  // rather than printing a placeholder the customer cannot pay to.
  const paymentNumbers = settings?.payment_numbers?.trim();
  return (
    <article dir="rtl" data-invoice-document className="mx-auto w-full max-w-2xl break-words rounded-3xl border border-invoice-rule bg-invoice-paper px-5 py-7 font-sans text-invoice-ink sm:px-8 sm:py-9">
      <header className="border-b border-invoice-rule pb-6 text-center">
        <p className="text-3xl font-bold">{businessName || "فاتورة النشاط"}</p>
        {businessPhone && <p className="mt-2 text-sm text-invoice-muted">📞 <bdi dir="ltr">{businessPhone}</bdi></p>}
        <h1 className="mt-5 text-2xl font-bold">🧾 {paid ? "فاتورة دفع" : "فاتورة التجديد"}</h1>
        <p className="mt-3 text-xs text-invoice-muted"><bdi>{invoice.invoice_number}</bdi> · {paid ? "مدفوعة" : overdue ? "متأخرة" : "في مهلة السداد"}</p>
      </header>

      <section className="space-y-4 border-b border-invoice-rule py-6 text-base sm:text-lg">
        <p>👤 <strong>اسم العميل:</strong> {invoice.customer?.name || "غير مسجل"}</p>
        <p>📱 <strong>الرقم المشترك:</strong> <bdi>{phone || "غير مسجل"}</bdi></p>
        <p>📦 <strong>الباقة:</strong> {invoice.subscription ? renewalPackageLabel(invoice.subscription) : "اشتراك إنترنت"}</p>
        <p>💰 <strong>{paid ? "المبلغ المدفوع" : "سعر الباقة"}:</strong> {money(invoice.amount)}</p>
        <div className="space-y-2 pt-1 text-sm text-invoice-muted">
          <p>تاريخ الإصدار: <bdi>{formatDate(invoice.invoice_date)}</bdi>{group && ` · مجموعة فواتير يوم ${group}`}</p>
          {invoice.billing_period && <p>موعد التجديد: {cycleLabel(invoice.billing_period)}</p>}
          {!paid && <p className="font-semibold text-invoice-ink">📅 آخر موعد للسداد: {deadlineLabel(invoice)}</p>}
        </div>
      </section>

      {paid ? (
        <section className="space-y-3 border-b border-invoice-rule py-7 text-center">
          <p className="text-xl font-bold text-invoice-money">✅ تم استلام المبلغ بنجاح</p>
          <p className="text-sm text-invoice-muted">تاريخ الدفع: <bdi>{formatDateTime(invoice.paid_at)}</bdi></p>
          {invoice.transfer_from && <p>رقم التحويل: <bdi>{invoice.transfer_from}</bdi></p>}
        </section>
      ) : (
        <>
          {paymentNumbers && (
            <section className="border-b border-invoice-rule py-6">
              <h2 className="text-lg font-bold">💳 طريقة الدفع</h2>
              <p dir="ltr" className="my-5 text-center text-3xl font-bold text-invoice-money sm:text-4xl">{paymentNumbers}</p>
              <p className="text-center text-lg font-semibold">InstaPay أو محفظة إلكترونية</p>
            </section>
          )}
          <section className="space-y-3 border-b border-invoice-rule py-6">
            <h2 className="text-lg">📸 بعد التحويل برجاء إرسال:</h2>
            <ul className="list-inside list-disc space-y-2">
              <li>صورة إيصال التحويل.</li>
              <li>رقم الهاتف الذي تم التحويل منه.</li>
            </ul>
            <p className="text-sm text-invoice-muted">لا يُعتبر الدفع مؤكدًا إلا بعد تأكيد استلام المبلغ.</p>
          </section>
          <section className="py-6 text-center">
            <h2 className="mb-4 text-lg font-bold text-invoice-alert">⚠️ تنبيه مهم</h2>
            <p className="leading-8">في حالة عدم السداد قبل الموعد النهائي المحدد، سيتم إزالة رقمك من الباقة.</p>
          </section>
        </>
      )}
      <footer className="pt-3 text-center text-sm text-invoice-muted">{invoiceFooter || (businessName ? `شكرًا لثقتكم في ${businessName}` : "شكرًا لثقتكم")}</footer>
    </article>
  );
}
