import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { Field, Segmented } from "./common";
import { LineFields, emptyLine } from "./line-fields";
import { useRun } from "./use-run";
import { useWhatsApp } from "./use-whatsapp";
import { bookingMessage } from "@/lib/messages";
import { createCustomer, updateCustomer, type CustomerInput, type LineInput } from "@/lib/actions";
import type { Customer } from "@/lib/data";

function blank(status: "active" | "reserved"): CustomerInput {
  return { name: "", whatsapp_number: "", renewal_number: "", notes: "", status, is_vip: false, auto_invoice: true };
}

export function CustomerDialog({
  open,
  onOpenChange,
  customer,
  defaultStatus = "active",
  showStatusSelector = true,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  customer?: Customer | null;
  defaultStatus?: "active" | "reserved";
  showStatusSelector?: boolean;
}) {
  const editing = !!customer;
  const [form, setForm] = useState<CustomerInput>(blank(defaultStatus));
  const [line, setLine] = useState<LineInput>(emptyLine());
  const [withLine, setWithLine] = useState(true);
  const { run, busy } = useRun();
  const wa = useWhatsApp();
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    if (customer) {
      setForm({
        name: customer.name,
        whatsapp_number: customer.whatsapp_number,
        renewal_number: customer.renewal_number,
        notes: customer.notes,
        status: customer.status === "reserved" ? "reserved" : "active",
        is_vip: customer.is_vip,
        auto_invoice: customer.auto_invoice,
      });
    } else {
      setForm(blank(defaultStatus));
      setLine(emptyLine());
      setWithLine(true);
    }
  }, [open, customer, defaultStatus]);

  const set = (p: Partial<CustomerInput>) => setForm((f) => ({ ...f, ...p }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) return void toast.error("اكتب اسم العميل");
    if (form.whatsapp_number && form.whatsapp_number.replace(/\D/g, "").length < 10) return void toast.error("رقم واتساب غير صحيح");
    if (!editing && withLine && !line.package_id && !line.price) return void toast.error("اختر باقة للخط أو ألغِ إضافة الخط");
    if (editing && customer) {
      const okRes = await run(() => updateCustomer(customer.id, form), "تم حفظ بيانات العميل");
      if (okRes !== undefined) onOpenChange(false);
    } else {
      const created = await run(() => createCustomer(form, withLine ? line : null), form.status === "reserved" ? "تم تسجيل الحجز" : "تمت إضافة العميل");
      if (created) {
        onOpenChange(false);
        const phone = created.whatsapp_number.trim();
        if (created.status === "reserved" && wa.settings?.whatsapp_auto_booking) {
          if (phone) {
            const lines = created.subscriptions.filter((subscription) => subscription.status === "active");
            void wa.sendMessage(
              { phone, text: bookingMessage(created, lines), kind: "booking", customerId: created.id },
              { forceDirect: true },
            );
          } else {
            toast.warning("تم تسجيل الحجز، لكن لا يوجد رقم واتساب لإرسال التأكيد");
          }
        }
        navigate({ to: "/customers/$id", params: { id: created.id } });
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? "تعديل بيانات العميل" : form.status === "reserved" ? "حجز عميل جديد" : "إضافة عميل جديد"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          {!editing && showStatusSelector && (
            <Segmented
              value={form.status}
              onChange={(v) => set({ status: v })}
              options={[
                { value: "active", label: "عميل نشط" },
                { value: "reserved", label: "حجز (لم يُفعّل بعد)" },
              ]}
            />
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="اسم العميل *">
                <Input value={form.name} onChange={(e) => set({ name: e.target.value })} autoFocus />
              </Field>
            </div>
            <Field label="رقم واتساب">
              <Input inputMode="tel" dir="ltr" className="text-start" value={form.whatsapp_number} onChange={(e) => set({ whatsapp_number: e.target.value })} />
            </Field>
            <Field label="رقم التجديد">
              <Input inputMode="tel" dir="ltr" className="text-start" value={form.renewal_number} onChange={(e) => set({ renewal_number: e.target.value })} />
            </Field>
            <div className="sm:col-span-2">
              <Field label="ملاحظات">
                <Textarea rows={2} value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
              </Field>
            </div>
            <label className="flex items-center justify-between gap-3 rounded-xl border p-3">
              <span className="text-sm">عميل VIP (عدة خطوط)</span>
              <Switch checked={form.is_vip} onCheckedChange={(v) => set({ is_vip: v })} />
            </label>
            <label className="flex items-center justify-between gap-3 rounded-xl border p-3">
              <span className="text-sm">إصدار الفواتير تلقائيًا</span>
              <Switch checked={form.auto_invoice} onCheckedChange={(v) => set({ auto_invoice: v })} />
            </label>
          </div>

          {!editing && defaultStatus === "reserved" && (
            <Field label="موعد التجديد للحجز">
              <Segmented
                value={line.renewal_day}
                onChange={(v) => setLine((current) => ({ ...current, renewal_day: v }))}
                options={[
                  { value: 1, label: "تجديد يوم 1" },
                  { value: 15, label: "تجديد يوم 15" },
                ]}
              />
            </Field>
          )}

          {!editing && (
            <div className="space-y-3 rounded-2xl border bg-muted/40 p-3">
              <label className="flex items-center justify-between gap-3">
                <span className="font-semibold">بيانات الخط والباقة</span>
                <Switch checked={withLine} onCheckedChange={setWithLine} />
              </label>
              {withLine && <LineFields value={line} onChange={setLine} showLabel={form.is_vip} showRenewalDay={defaultStatus !== "reserved"} />}
            </div>
          )}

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
