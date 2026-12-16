import { lazy, Suspense, useRef, useState } from "react";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Download, Printer, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorBox, Loading } from "@/components/app/common";
import { invoiceQuery, settingsQuery } from "@/lib/data";
import { isOverdue } from "@/lib/rules";
import { useClock } from "@/components/app/use-clock";
import { RenewalInvoice } from "@/components/app/renewal-invoice";

const PaymentRequestButtons = lazy(() =>
  import("@/components/app/whatsapp").then((module) => ({
    default: module.PaymentRequestButtons,
  })),
);

export const Route = createFileRoute("/_authenticated/invoices/$id")({
  head: () => ({ meta: [{ title: "فاتورة | Net Lite" }, { name: "description", content: "فاتورة وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "فاتورة | Net Lite" }, { property: "og:description", content: "فاتورة وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: InvoiceView,
});

function InvoiceView() {
  const { id } = Route.useParams();
  const router = useRouter();
  const now = useClock();
  const q = useQuery(invoiceQuery(id));
  const settings = useQuery(settingsQuery());
  const ref = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);

  if (q.isLoading || settings.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} onRetry={() => q.refetch()} />;
  const inv = q.data;
  if (!inv) return <EmptyState title="الفاتورة غير موجودة" action={<Button asChild><Link to="/customers">العملاء</Link></Button>} />;
  if (inv.status !== "paid") return <EmptyState title="الفاتورة ستظهر بعد تأكيد الدفع" action={<Button asChild><Link to="/customers/$id" params={{ id: inv.customer_id }}>العودة للعميل</Link></Button>} />;
  if (settings.error) return <ErrorBox error={settings.error} onRetry={() => settings.refetch()} />;

  async function download() {
    if (!ref.current) return;
    setBusy(true);
    try {
      const { toPng } = await import("html-to-image");
      const url = await toPng(ref.current, { pixelRatio: 2, cacheBust: true });
      const a = document.createElement("a");
      a.href = url;
      a.download = `${q.data?.invoice_number ?? "NET-LITE"}.png`;
      a.click();
      toast.success("تم تنزيل الفاتورة");
    } catch {
      toast.error("تعذر تنزيل الفاتورة، جرّب الطباعة كـ PDF");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" onClick={() => router.history.back()}>
          <ArrowRight className="size-4" /> رجوع
        </Button>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => window.print()}>
            <Printer /> طباعة / PDF
          </Button>
          <Button onClick={download} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Download />} تنزيل صورة
          </Button>
        </div>
      </div>

      <div ref={ref}>
        <RenewalInvoice invoice={inv} overdue={isOverdue(inv, now)} settings={settings.data ?? null} />
      </div>
      {inv.status === "pending" && inv.customer && (
        <div className="no-print">
          <Suspense fallback={null}>
            <PaymentRequestButtons name={inv.customer.name} phone={inv.customer.whatsapp_number || inv.customer.renewal_number} invoices={[inv]} />
          </Suspense>
        </div>
      )}
      {isOverdue(inv, now) && <p className="no-print text-sm font-semibold text-destructive">انتهت مهلة السداد — مستحق للإزالة، بانتظار تأكيد المسؤول؛ لم تتم إزالة الخط.</p>}
    </div>
  );
}
