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
import { useRenewalDays } from "@/lib/tenant-context";
import { bookingMessage } from "@/lib/messages";
import { createCustomer, updateCustomer, type CustomerInput, type LineInput } from "@/lib/actions";
import type { Customer } from "@/lib/data";
import { digitsOnly } from "@/lib/numeric-input";

// A merchant who has to leave this form to create their first package or
// family line must not lose what they typed. The draft is kept per tab.
const DRAFT_KEY = "nl-customer-draft";

type CustomerDraft = { form: CustomerInput; line: LineInput };

function readDraft(): CustomerDraft | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CustomerDraft;
    if (!parsed || typeof parsed !== "object" || !parsed.form || !parsed.line) return null;
    return parsed;
  } catch {
    return null;
  }
}

function clearDraft() {
  try { sessionStorage.removeItem(DRAFT_KEY); } catch { /* storage may be unavailable */ }
}

function blank(status: "active" | "reserved"): CustomerInput {
  return { name: "", whatsapp_number: "", renewal_number: "", notes: "", status, is_vip: false, auto_invoice: true };
}

export function CustomerDialog({
  open,
  onOpenChange,
  customer,
  defaultStatus = "active",
  showStatusSelector = true,
  fastOpen = false,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  customer?: Customer | null;
  defaultStatus?: "active" | "reserved";
  showStatusSelector?: boolean;
  fastOpen?: boolean;
}) {
  const editing = !!customer;
  const [form, setForm] = useState<CustomerInput>(blank(defaultStatus));
  const [line, setLine] = useState<LineInput>(emptyLine());
  const { run, busy } = useRun();
  const wa = useWhatsApp();
  const navigate = useNavigate();
  const { days } = useRenewalDays();

  useEffect(() => {
    if (!open) return;
    if (customer) {
      setForm({
        name: customer.name,
        whatsapp_number: customer.whatsapp_number,
        // Keep existing renewal data unchanged; this field is no longer editable in the dialog.
        renewal_number: customer.renewal_number,
        notes: customer.notes,
        status: customer.status === "reserved" ? "reserved" : "active",
        is_vip: customer.is_vip,
        auto_invoice: true,
      });
    } else {
      const draft = readDraft();
      setForm(draft?.form ?? blank(defaultStatus));
      setLine(draft?.line ?? emptyLine());
    }
  }, [open, customer, defaultStatus]);

  useEffect(() => {
    if (!open || editing) return;
    try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ form, line })); } catch { /* storage may be unavailable */ }
  }, [open, editing, form, line]);

  const set = (p: Partial<CustomerInput>) => setForm((f) => ({ ...f, ...p }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) return void toast.error("اكتب اسم العميل");
    if (form.whatsapp_number && form.whatsapp_number.replace(/\D/g, "").length < 10) return void toast.error("رقم واتساب غير صحيح");
    if (!editing) {
      if (!line.package_id) return void toast.error("اختر الباقة قبل حفظ العميل");
      if (!line.activation_number.trim()) return void toast.error("رقم التفعيل مطلوب قبل حفظ العميل");
      if (form.status !== "reserved" && !line.family_number.trim()) return void toast.error("رقم المجموعة العائلية / Emerald مطلوب قبل حفظ العميل");
      if (!days.includes(line.renewal_day)) return void toast.error(`حدد موعد التجديد يوم ${days.join(" أو ")}`);
    }
    if (editing && customer) {
      const okRes = await run(() => updateCustomer(customer.id, form), "تم حفظ بيانات العميل", ["customers", "invoices", "stats"]);
      if (okRes !== undefined) onOpenChange(false);
    } else {
      const created = await run(() => createCustomer(form, line), form.status === "reserved" ? "تم تسجيل الحجز" : "تمت إضافة العميل", ["customers", "invoices", "stats"]);
      if (created) {
        clearDraft();
        onOpenChange(false);
        const phone = created.whatsapp_number.trim();
        if (created.status === "reserved" && wa.settings?.whatsapp_auto_booking) {
          if (phone) {
            const lines = created.subscriptions.filter((subscription) => subscription.status === "active");
            void wa.sendMessage(
              { phone, text: bookingMessage(created, lines, wa.settings), kind: "booking", customerId: created.id },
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
      <DialogContent className={`nl-customer-dialog max-w-2xl${fastOpen ? " nl-fast-entry-dialog" : ""}`}>
        <DialogHeader className="nl-customer-dialog-header">
          <DialogTitle>{editing ? "تعديل بيانات العميل" : form.status === "reserved" ? "حجز عميل جديد" : "إضافة عميل جديد"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="nl-customer-dialog-form space-y-4">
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
              <Input inputMode="tel" dir="ltr" className="text-start" value={form.whatsapp_number} onChange={(e) => set({ whatsapp_number: digitsOnly(e.target.value) })} />
            </Field>
            {editing && (
              <Field label="رقم التجديد">
                <Input inputMode="tel" dir="ltr" className="text-start" value={form.renewal_number} onChange={(e) => set({ renewal_number: digitsOnly(e.target.value) })} />
              </Field>
            )}
            {editing && (
              <div className="sm:col-span-2">
                <Field label="ملاحظات">
                  <Textarea rows={2} value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
                </Field>
              </div>
            )}
            <label className="nl-customer-dialog-vip flex items-center justify-between gap-3 rounded-xl border p-3">
              <span className="text-sm">عميل VIP (عدة خطوط)</span>
              <Switch checked={form.is_vip} onCheckedChange={(v) => set({ is_vip: v })} />
            </label>
          </div>

          {!editing && (
            <div className="nl-customer-dialog-line space-y-3 rounded-2xl border p-3">
              <p className="font-semibold">بيانات الخط والباقة — خط العيلة يمكن إضافته عند التفعيل للحجز</p>
              <LineFields value={line} onChange={setLine} showLabel={form.is_vip} showRenewalDay familyRequired={form.status !== "reserved"} />
            </div>
          )}

          <DialogFooter className="nl-customer-dialog-footer">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                clearDraft();
                onOpenChange(false);
              }}
            >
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
