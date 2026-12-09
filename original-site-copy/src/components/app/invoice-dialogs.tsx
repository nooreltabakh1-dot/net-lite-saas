import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { CheckCircle2, FileText, ImageIcon, Pencil, Trash2, Undo2, Upload, Loader2 } from "lucide-react";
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
  markUnpaid,
  removeInvoiceImage,
  updateInvoice,
  uploadInvoiceImage,
} from "@/lib/actions";
import type { Invoice, InvoiceWithRefs, Subscription } from "@/lib/data";
import { cycleLabel, deadlineLabel, formatDateTime, invoiceIssueDate, isOverdue, isValidCycleDate, money, packageLabel, paymentDeadlineDate, renewalPeriodForIssue, todayCairo } from "@/lib/rules";

const MAX_IMG = 10 * 1024 * 1024;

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
  const { run, busy } = useRun();

  useEffect(() => {
    if (!open) return;
    if (invoice) {
      setSubId(invoice.subscription_id ?? "");
      setAmount(Number(invoice.amount));
      setDue(invoice.due_date);
      setPeriod(invoice.billing_period ?? "");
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
    if (period && !isValidCycleDate(period)) return void toast.error("دورة التجديد يجب أن تكون يوم 1 أو 15");
    const line = lines.find((l) => l.id === subId);
    if (period && line && Number(period.slice(8, 10)) !== line.renewal_day) return void toast.error("دورة التجديد لا تطابق مجموعة الخط المختار");
    const r = await run(
      async () => {
        if (invoice)
          await updateInvoice(invoice.id, {
            subscription_id: subId || null,
            amount,
            due_date: due,
            billing_period: period || null,
            payment_notes: notes.trim(),
          });
        else
          await createInvoice({ customer_id: customerId, subscription_id: subId || null, amount, due_date: due, billing_period: period || null, payment_notes: notes });
        return true;
      },
      invoice ? "تم تعديل الفاتورة" : "تم إصدار الفاتورة",
    );
    if (r !== undefined) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{invoice ? "تعديل الفاتورة" : "فاتورة جديدة"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <Field label="الخط">
            <NativeSelect
              value={subId}
              onChange={(e) => {
                setSubId(e.target.value);
                const l = lines.find((x) => x.id === e.target.value);
                if (l && !invoice) {
                  setAmount(Number(l.price));
                  const cycle = renewalPeriodForIssue(todayCairo(), l.renewal_day);
                  setPeriod(cycle);
                  setDue(invoiceIssueDate(cycle));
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
              <Input type="number" inputMode="decimal" min={0} value={amount || ""} onChange={(e) => setAmount(Number(e.target.value))} />
            </Field>
            <Field label={subId || period ? "تاريخ نزول الفاتورة" : "تاريخ السداد"}>
              <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} readOnly={!!period} required />
            </Field>
          </div>
          <Field label="دورة التجديد (اختياري)" hint="يوم التجديد 1 أو 15 (فاتورته تنزل يوم 28 أو 12). تمنع تكرار فاتورة نفس الدورة لنفس الخط.">
            <Input type="date" value={period} onChange={(e) => { setPeriod(e.target.value); if (e.target.value && isValidCycleDate(e.target.value)) setDue(invoiceIssueDate(e.target.value)); }} />
          </Field>
          {(subId || period) && <p className="text-sm font-medium">آخر موعد للسداد: {paymentDeadlineDate(period ? invoiceIssueDate(period) : due, period ? Number(period.slice(8, 10)) : lines.find((l) => l.id === subId)?.renewal_day ?? 1)} · الساعة 4:00 عصرًا بتوقيت القاهرة</p>}
          <Field label="ملاحظات">
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              إلغاء
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "جارٍ الحفظ..." : "حفظ"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PayDialog({ open, onOpenChange, invoice }: { open: boolean; onOpenChange: (v: boolean) => void; invoice: InvoiceWithRefs | null }) {
  const [notes, setNotes] = useState("");
  const [from, setFrom] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [notify, setNotify] = useState(false);
  const { run, busy } = useRun();
  const wa = useWhatsApp();
  const phone = invoice?.customer ? invoice.customer.whatsapp_number || invoice.customer.renewal_number : "";
  useEffect(() => {
    if (open && invoice) {
      setNotes(invoice.payment_notes);
      setFrom(invoice.transfer_from);
      setFile(null);
      setNotify(!!wa.settings?.whatsapp_auto_paid);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, invoice]);
  if (!invoice) return null;
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (file && file.size > MAX_IMG) return void toast.error("حجم الصورة أكبر من 10 ميجا");
    const inv = invoice;
    if (!inv) return;
    const r = await run(
      () => markPaid(inv.id, { notes, transfer_from: from, file, oldPath: inv.image_path }),
      "تم تأكيد الدفع",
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
            <Input inputMode="tel" dir="ltr" className="text-start" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="صورة الإيصال (اختياري)">
            <label className="flex h-11 cursor-pointer items-center gap-2 rounded-xl border border-dashed bg-card px-3 text-sm text-muted-foreground hover:bg-accent">
              <Upload className="size-4" />
              <span className="truncate">{file ? file.name : "اختر صورة أو التقط بالكاميرا"}</span>
              <input type="file" accept="image/*" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </label>
          </Field>
          <p className="text-sm text-warning">صورة الإيصال وحدها لا تؤكد الدفع؛ اضغط تأكيد الدفع بعد التحقق من استلام المبلغ.</p>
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
  const fileRef = useRef<HTMLInputElement>(null);
  const { run, busy } = useRun();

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
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            if (f.size > MAX_IMG) return void toast.error("حجم الصورة أكبر من 10 ميجا");
            const r = await run(() => uploadInvoiceImage(invoice.id, f, invoice.image_path), "تم رفع الصورة");
            if (r) onOpenChange(false);
          }}
        />
        <DialogFooter>
          {invoice.image_path && (
            <Button
              variant="destructive-outline"
              disabled={busy}
              onClick={async () => {
                const path = invoice.image_path;
                if (!path) return;
                const r = await run(() => removeInvoiceImage(invoice.id, path), "تم حذف الصورة");
                if (r !== undefined) onOpenChange(false);
              }}
            >
              <Trash2 /> حذف الصورة
            </Button>
          )}
          <Button disabled={busy} onClick={() => fileRef.current?.click()}>
            <Upload /> {invoice.image_path || invoice.image_url ? "استبدال الصورة" : "رفع صورة"}
          </Button>
        </DialogFooter>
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
  const [unpay, setUnpay] = useState(false);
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
            آخر موعد للسداد {deadlineLabel(invoice)} · {money(invoice.amount)}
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
        ) : (
          <Button size="sm" variant="outline" onClick={() => setUnpay(true)} disabled={busy}>
            <Undo2 /> إلغاء الدفع
          </Button>
        )}
        <Button size="sm" variant="outline" asChild>
          <Link to="/invoices/$id" params={{ id: invoice.id }}>
            <FileText /> عرض / تنزيل
          </Link>
        </Button>
        <Button size="sm" variant="outline" onClick={() => setImg(true)}>
          <ImageIcon /> {hasImage ? "الإيصال" : "إرفاق صورة"}
        </Button>
        {lines && (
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
        onConfirm={() => run(() => deleteInvoice(invoice.id, invoice.image_path), "تم حذف الفاتورة")}
      />
      <ConfirmDialog
        open={unpay}
        onOpenChange={setUnpay}
        title="إلغاء تأكيد الدفع؟"
        description="ستعود الفاتورة إلى قائمة غير المسددين."
        onConfirm={() => run(() => markUnpaid(invoice.id), "تم إلغاء الدفع")}
      />
    </Card>
  );
}
