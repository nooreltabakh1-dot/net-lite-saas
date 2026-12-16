import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "./common";
import { useRun } from "./use-run";
import { activateCustomer } from "@/lib/actions";
import type { BookingCustomerListItem } from "@/lib/data";
import { packageLabel, todayCairo } from "@/lib/rules";

export function ActivateDialog({ open, onOpenChange, customer }: { open: boolean; onOpenChange: (v: boolean) => void; customer: BookingCustomerListItem | null }) {
  const [date, setDate] = useState(todayCairo());
  const [nums, setNums] = useState<Record<string, string>>({});
  const { run, busy } = useRun();
  useEffect(() => {
    if (open && customer) {
      setDate(todayCairo());
      setNums(Object.fromEntries(customer.subscriptions.map((s) => [s.id, s.activation_number])));
    }
  }, [open, customer]);
  if (!customer) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>تفعيل {customer.name}</DialogTitle>
          <DialogDescription>سينتقل العميل إلى قسم العملاء النشطين.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(() => activateCustomer(customer.id, { activation_date: date, numbers: nums }), "تم تفعيل العميل", ["customers", "stats"]);
            if (r !== undefined) onOpenChange(false);
          }}
        >
          <Field label="تاريخ التفعيل">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          {customer.subscriptions.map((s) => (
            <Field key={s.id} label={`رقم التفعيل — ${s.label ? s.label + " · " : ""}${packageLabel(s)}`}>
              <Input
                inputMode="tel"
                dir="ltr"
                className="text-start"
                value={nums[s.id] ?? ""}
                onChange={(e) => setNums((n) => ({ ...n, [s.id]: e.target.value }))}
              />
            </Field>
          ))}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              إلغاء
            </Button>
            <Button type="submit" disabled={busy}>
              تفعيل
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
