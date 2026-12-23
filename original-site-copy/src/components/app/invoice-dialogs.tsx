import { useQuery } from '@tanstack/react-query';
import { settingsQuery } from '@/lib/data';
import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { CheckCircle2, FileText, ImageIcon, Pencil, Trash2, Loader2 } from "lucide-react";
import { Field, Num, Pill, Card } from "./common";
import { NativeSelect } from "./native-select";
import { ConfirmDialog } from "./confirm";
import { useRun } from "./use-run";
import { useWhatsApp } from "./use-whatsapp";
import { useClock } from "./use-clock";
import { Switch } from "@/components/ui/switch";
import { paidMessage } from "@/lib/messages";
import {
  createInvoice,
  deleteInvoice,
  invoiceImageUrl,
  markPaid,
  updateInvoice,
} from "@/lib/actions";
import type { Invoice, InvoiceWithRefs, Subscription } from "@/lib/data";
import { cycleLabel, deadlineLabel, formatDateTime, invoiceDayFor, invoiceIssueDate, isOverdue, isValidCycleDate, money, packageLabel, paymentDeadlineDate, renewalPeriodForIssue, todayCairo } from "@/lib/rules";
import { DateInput } from "./date-input";
import { useRenewalDays } from "@/lib/tenant-context";
import { invoiceCreationSignature, normalizeInvoiceCreationPayload } from "@/lib/invoice-idempotency";
import { digitsOnly, digitsWithDecimal } from "@/lib/numeric-input";


export function InvoiceFormDialog({
  open,
  onOpenChange,
  customerId,
  lines,
  invoice,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  customerId: string;
  lines: Subscription[];
  invoice?: Invoice | null;
}) {
  const [subId, setSubId] = useState<string>("");
  const [amount, setAmount] = useState<number>(0);
  const [due, setDue] = useState(todayCairo());
  const [period, setPeriod] = useState("");
  const [notes, setNotes] = useState("");
  const fallbackRequestIds = useRef<Record<string, string>>({});
  const { run, busy } = useRun();
  // A save that takes tens of seconds looks frozen unless it counts. The button stays
  // disabled the whole time, and the count shows the save is still working.
  const [busySeconds, setBusySeconds] = useState(0);
  useEffect(() => {
    if (!busy) {
      setBusySeconds(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => setBusySeconds(Math.floor((Date.now() - startedAt) / 1000)), 500);
    return () => window.clearInterval(timer);
  }, [busy]);
  const { days } = useRenewalDays();
  // Issuing an invoice for a merchant with no InstaPay or wallet number gives the
  // customer nothing to pay with, so the dialog warns first. It never blocks.
  const settings = useQuery(settingsQuery());
  const missingPaymentNumber = Boolean(settings.data) && !settings.data?.payment_numbers?.trim();

  function invoiceRequestId(payload: ReturnType<typeof normalizeInvoiceCreationPayload>) {
    const signature = invoiceCreationSignature(payload);
    const storageKey = `net-lite-invoice-create:${customerId}`;
    try {
      const raw = window.sessionStorage.getItem(storageKey);
      const parsed: unknown = raw ? JSON.parse(raw) : {};
      const requests = parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : {};
      const existing = requests[signature];
      if (typeof existing === "string" && /^[0-9a-f-]{36}$/i.test(existing)) return existing;
      const id = crypto.randomUUID();
      const retained = Object.fromEntries(
        Object.entries(requests).filter(([, value]) => typeof value === "string").slice(-7),
      );
      window.sessionStorage.setItem(storageKey, JSON.stringify({ ...retained, [signature]: id }));
      return id;
    } catch {
      return fallbackRequestIds.current[signature] ??= crypto.randomUUID();
    }
  }

  function clearInvoiceRequestIds() {
    try {
      window.sessionStorage.removeItem(`net-lite-invoice-create:${customerId}`);
    } catch {
      // The in-memory fallback is still cleared after a confirmed save.
    }
    fallbackRequestIds.current = {};
  }

  useEffect(() => {
    if (!open) return;
    if (invoice) {
      setSubId(invoice.subscription_id ?? "");
      setAmount(Number(invoice.amount));
      setDue(invoice.due_date);
      setPeriod(invoice.subscription_id ? (invoice.billing_period ?? "") : "");
      setNotes(invoice.payment_notes);
    } else {
      const first = lines.find((l) => l.status === "active");
      setSubId(first?.id ?? "");
      setAmount(first ? Number(first.price) : 0);
      const cycle = first ? renewalPeriodForIssue(todayCairo(), first.renewal_day) : "";
      setDue(cycle ? invoiceIssueDate(cycle) : todayCairo());
      setPeriod(cycle);
      setNotes("");
    }
  }, [open, invoice, lines]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!(amount > 0)) return void toast.error("اكتب مبلغ الفاتورة");
    if (subId && period && !isValidCycleDate(period, days)) return void toast.error(`دورة التجديد يجب أن تكون يوم ${days.join(" أو ")}`);
    const line = lines.find((l) => l.id === subId);
    if (subId && period && line && Number(period.slice(8, 10)) !== line.renewal_day) return void toast.error("دورة التجديد لا تطابق مجموعة الخط المختار");
    const r = await run(
      async () => {
        if (invoice)
          await updateInvoice(customerId, invoice.id, {
            subscription_id: subId || null,
            amount,
            due_date: due,
            billing_period: subId ? (period || null) : null,
            payment_notes: notes.trim(),
          });
        else {
          const payload = normalizeInvoiceCreationPayload({
            customer_id: customerId,
            subscription_id: subId || null,
            amount,
            due_date: due,
            billing_period: subId ? (period || null) : null,
            payment_notes: notes,
          });
          await createInvoice({ ...payload, id: invoiceRequestId(payload) });
        }
        return true;
      },
      invoice ? "تم تعديل الفاتورة" : "تم إصدار الفاتورة",
      ["invoices", "stats"],
    );
    if (r !== undefined) {
      if (!invoice) clearInvoiceRequestIds();
      onOpenChange(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{invoice ? "تعديل الفاتورة" : "فاتورة جديدة"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          {!invoice && missingPaymentNumber && (
            <div role="status" className="rounded-xl border border-warning/40 bg-warning/10 p-3">
              <p className="text-sm font-semibold">مفيش رقم دفع محفوظ في الإعدادات</p>
              <p className="mt-1 text-xs text-muted-foreground">
                الفاتورة دي هتوصل للعميل من غير رقم InstaPay أو محفظة يحوّل عليها، ومش هيعرف يدفع إزاي. تقدر تصدرها برضه، لكن الأفضل تضيف رقم الدفع الأول.
              </p>
              <Button type="button" size="sm" variant="outline" className="mt-2" asChild>
                <Link to="/settings">افتح الإعدادات وأضف رقم الدفع</Link>
              </Button>
            </div>
          )}
          <Field label="الخط">
            <NativeSelect
              value={subId}
              onChange={(e) => {
                setSubId(e.target.value);
                const l = lines.find((x) => x.id === e.target.value);
                if (!l) {
                  // An unlinked invoice is a one-off customer charge, never a billing cycle.
                  setPeriod("");
                  setDue(todayCairo());
                } else if (!invoice) {
                  setAmount(Number(l.price));
                  const cycle = renewalPeriodForIssue(todayCairo(), l.renewal_day);
                  setPeriod(cycle);
                  setDue(invoiceIssueDate(cycle));
                } else if (!invoice.subscription_id) {
                  setPeriod("");
                  setDue(todayCairo());
                }
              }}
            >
              <option value="">بدون ربط بخط</option>
              {lines.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label ? `${l.label} · ` : ""}
                  {packageLabel(l)} — تجديد يوم {l.renewal_day}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="المبلغ (جنيه)">
              <Input type="number" inputMode="decimal" min={0} value={amount || ""} onChange={(e) => setAmount(Number(digitsWithDecimal(e.target.value)))} />
            </Field>
            <Field label={subId || period ? "تاريخ نزول الفاتورة" : "تاريخ السداد"}>
              <DateInput value={due} onValueChange={setDue} readOnly={!!period} required title="تاريخ السداد" />
            </Field>
          </div>
          {subId && (
            <>
              <Field label="دورة التجديد (اختياري)" hint={`يوم التجديد ${days.join(" أو ")} (فاتورته تنزل يوم ${days.map(invoiceDayFor).join(" أو ")}). تمنع تكرار فاتورة نفس الدورة لنفس الخط.`}>
                <DateInput value={period} onValueChange={(iso) => { setPeriod(iso); if (iso && isValidCycleDate(iso, days)) setDue(invoiceIssueDate(iso)); }} title="دورة التجديد" />
              </Field>
              {period && <p className="text-sm font-medium">آخر موعد للسداد: {paymentDeadlineDate(invoiceIssueDate(period), Number(period.slice(8, 10)))} · الساعة 4:00 عصرًا بتوقيت القاهرة</p>}
            </>
          )}
          <Field label="ملاحظات">
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              إلغاء
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? (busySeconds >= 1 ? `جارٍ الحفظ... ${busySeconds} ثانية` : "جارٍ الحفظ...") : "حفظ"}
            </Button>
          </DialogFooter>
          {busy && busySeconds >= 15 && (
            <p role="status" className="text-xs text-muted-foreground">
              الحفظ بياخد وقت أطول من المعتاد، متقفلش الصفحة. لو عدّى دقيقة، افتح قائمة الفواتير وتأكد قبل ما تحاول تاني — إعادة المحاولة مش بتنشئ فاتورة مكررة.
            </p>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PayDialog({ open, onOpenChange, invoice }: { open: boolean; onOpenChange: (v: boolean) => void; invoice: InvoiceWithRefs | null }) {
  const [notes, setNotes] = useState("");
  const [from, setFrom] = useState("");
  const [notify, setNotify] = useState(false);
  const { run, busy } = useRun();
  const wa = useWhatsApp();
  const phone = invoice?.customer ? invoice.customer.whatsapp_number || invoice.customer.renewal_number : "";
  useEffect(() => {
    if (open && invoice) {
      setNotes(invoice.payment_notes);
      setFrom(invoice.transfer_from);
      setNotify(!!wa.settings?.whatsapp_auto_paid);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, invoice]);
  if (!invoice) return null;
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const inv = invoice;
    if (!inv) return;
    const r = await run(
      () => markPaid(invoice.customer_id, inv.id, { notes, transfer_from: from }),
      "تم تأكيد الدفع",
      ["invoices", "stats"],
    );
    if (r === undefined) return;
    onOpenChange(false);
    if (notify && phone && inv.customer)
      void wa.sendMessage(
        { phone, text: paidMessage(wa.settings, inv.customer.name, inv), kind: "paid", customerId: inv.customer.id, invoiceIds: [inv.id] },
        { forceDirect: true },
      );
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>تأكيد دفع {money(invoice.amount)}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <Field label="تم التحويل من رقم (اختياري)">
            <Input inputMode="tel" dir="ltr" className="text-start" value={from} onChange={(e) => setFrom(digitsOnly(e.target.value))} />
          </Field>
          <p className="text-sm text-warning">لا تؤكد حالة الدفع إلا بعد التحقق من استلام المبلغ فعليًا.</p>
          <Field label="ملاحظات">
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          {phone && (
            <label className="flex items-center justify-between gap-3 rounded-xl border p-3 text-sm">
              <span>إرسال تأكيد استلام المبلغ للعميل على واتساب</span>
              <Switch checked={notify} onCheckedChange={setNotify} />
            </label>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              إلغاء
            </Button>
            <Button type="submit" variant="whatsapp" disabled={busy}>
              {busy ? "جارٍ الحفظ..." : "تأكيد الدفع"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Loads the receipt image only when opened (signed, short-lived URL). */
export function InvoiceImageDialog({ open, onOpenChange, invoice }: { open: boolean; onOpenChange: (v: boolean) => void; invoice: Invoice | null }) {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    setUrl(null);
    if (!open || !invoice) return;
    if (invoice.image_path) {
      setLoading(true);
      invoiceImageUrl(invoice.image_path)
        .then((u) => alive && setUrl(u))
        .catch((e: Error) => toast.error(e.message))
        .finally(() => alive && setLoading(false));
    } else if (invoice.image_url) setUrl(invoice.image_url);
    return () => {
      alive = false;
    };
  }, [open, invoice]);

  if (!invoice) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>صورة الفاتورة / الإيصال</DialogTitle>
        </DialogHeader>
        <div className="flex min-h-48 items-center justify-center rounded-xl bg-muted">
          {loading ? (
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          ) : url ? (
            <a href={url} target="_blank" rel="noreferrer">
              <img src={url} alt="صورة الإيصال" className="max-h-[60dvh] rounded-lg object-contain" />
            </a>
          ) : (
            <p className="text-sm text-muted-foreground">لا توجد صورة مرفقة</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function InvoiceStatusPill({ invoice }: { invoice: Invoice }) {
  const now = useClock();
  if (invoice.status === "paid") return <Pill tone="success">مدفوع</Pill>;
  if (isOverdue(invoice, now)) return <Pill tone="destructive">متأخر</Pill>;
  return <Pill tone="warning">في مهلة السداد</Pill>;
}

/** One invoice with all its actions; used on the customer page and the invoices list. */
export function InvoiceRow({ invoice, lines, showCustomer }: { invoice: InvoiceWithRefs; lines?: Subscription[]; showCustomer?: boolean }) {
  const now = useClock();
  const [pay, setPay] = useState(false);
  const [edit, setEdit] = useState(false);
  const [img, setImg] = useState(false);
  const [del, setDel] = useState(false);
  const { run, busy } = useRun();
  const hasImage = !!(invoice.image_path || invoice.image_url);

  return (
    <Card className="p-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Num className="font-semibold">{invoice.invoice_number}</Num>
            {invoice.billing_period && <Pill tone="muted">دورة {cycleLabel(invoice.billing_period)}</Pill>}
          </div>
          {showCustomer && invoice.customer && (
            <Link to="/customers/$id" params={{ id: invoice.customer.id }} className="mt-1 block font-medium hover:underline">
              {invoice.customer.name}
            </Link>
          )}
          <p className="mt-1 text-sm text-muted-foreground">
            {invoice.status === "paid" ? "المبلغ المدفوع" : "آخر موعد للسداد " + deadlineLabel(invoice)} · {money(invoice.amount)}
            {invoice.subscription && ` · ${invoice.subscription.label ? invoice.subscription.label + " · " : ""}${packageLabel(invoice.subscription)}`}
          </p>
          {invoice.status === "paid" && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              دُفع: <Num>{formatDateTime(invoice.paid_at)}</Num>
              {invoice.transfer_from && <> · من <Num>{invoice.transfer_from}</Num></>}
            </p>
          )}
          {invoice.payment_notes && <p className="mt-0.5 text-xs text-muted-foreground">{invoice.payment_notes}</p>}
          {isOverdue(invoice, now) && <p className="mt-2 text-sm font-semibold text-destructive">انتهت مهلة السداد — مستحق للإزالة من الباقة، بانتظار تأكيد المسؤول؛ لم تتم إزالة الخط.</p>}
        </div>
        <InvoiceStatusPill invoice={invoice} />
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {invoice.status === "pending" ? (
          <Button size="sm" variant="whatsapp" onClick={() => setPay(true)}>
            <CheckCircle2 /> تأكيد الدفع
          </Button>
        ) : null}
        <Button size="sm" variant="outline" asChild>
          <Link to="/invoices/$id" params={{ id: invoice.id }}>
            <FileText /> عرض الفاتورة
          </Link>
        </Button>
        {hasImage && (
          <Button size="sm" variant="outline" onClick={() => setImg(true)}>
            <ImageIcon /> عرض الإيصال
          </Button>
        )}
        {lines && invoice.status === "pending" && (
          <Button size="sm" variant="outline" onClick={() => setEdit(true)}>
            <Pencil /> تعديل
          </Button>
        )}
        <Button size="sm" variant="destructive-outline" onClick={() => setDel(true)}>
          <Trash2 /> حذف
        </Button>
      </div>
      <PayDialog open={pay} onOpenChange={setPay} invoice={invoice} />
      <InvoiceImageDialog open={img} onOpenChange={setImg} invoice={invoice} />
      {lines && <InvoiceFormDialog open={edit} onOpenChange={setEdit} customerId={invoice.customer_id} lines={lines} invoice={invoice} />}
      <ConfirmDialog
        open={del}
        onOpenChange={setDel}
        destructive
        title="حذف الفاتورة؟"
        description={`سيتم حذف الفاتورة ${invoice.invoice_number} نهائيًا${invoice.billing_period ? " ولن يُعاد إصدارها تلقائيًا لنفس الدورة" : ""}.`}
        confirmLabel="حذف"
        onConfirm={() => run(() => deleteInvoice(invoice.customer_id, invoice.id), "تم حذف الفاتورة", ["invoices", "stats"])}
      />

    </Card>
  );
}
