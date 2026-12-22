import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "./common";
import { DateInput } from "./date-input";
import { QueryState } from "./query-state";
import { useRun } from "./use-run";
import { useQuery } from "@tanstack/react-query";
import { activateCustomer } from "@/lib/actions";
import { groupsQuery, type BookingCustomerListItem, type CustomerWithLines } from "@/lib/data";
import { packageLabel, todayCairo } from "@/lib/rules";
import { digitsOnly } from "@/lib/numeric-input";

export function ActivateDialog({ open, onOpenChange, customer }: { open: boolean; onOpenChange: (v: boolean) => void; customer: BookingCustomerListItem | CustomerWithLines | null }) {
  const [date, setDate] = useState(todayCairo());
  const [nums, setNums] = useState<Record<string, string>>({});
  const [familyNumbers, setFamilyNumbers] = useState<Record<string, string>>({});
  const groupsResult = useQuery(groupsQuery());
  const groups = groupsResult.data ?? [];
  const groupsLoading = groupsResult.isLoading;
  const { run, busy } = useRun();
  const missingFamilyLines = useMemo(() => customer?.subscriptions.filter((s) => !s.family_number.trim()) ?? [], [customer]);
  useEffect(() => {
    if (open && customer) {
      setDate(todayCairo());
      setNums(Object.fromEntries(customer.subscriptions.map((s) => [s.id, s.activation_number])));
      setFamilyNumbers(Object.fromEntries(customer.subscriptions.filter((s) => !s.family_number.trim()).map((s) => [s.id, ""])));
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
            const r = await run(() => activateCustomer(customer.id, { activation_date: date, numbers: nums, family_numbers: familyNumbers }), "تم تفعيل العميل", ["customers", "stats"]);
            if (r !== undefined) onOpenChange(false);
          }}
        >
          <Field label="تاريخ التفعيل">
            <DateInput value={date} onValueChange={setDate} required title="تاريخ التفعيل" />
          </Field>
          {customer.subscriptions.map((s) => (
            <Field key={s.id} label={`رقم التفعيل — ${s.label ? s.label + " · " : ""}${packageLabel(s)}`}>
              <Input
                inputMode="tel"
                dir="ltr"
                className="text-start"
                value={nums[s.id] ?? ""}
                onChange={(e) => setNums((n) => ({ ...n, [s.id]: digitsOnly(e.target.value) }))}
              />
            </Field>
          ))}
          {missingFamilyLines.length > 0 && (
            <div className="space-y-3 rounded-xl border border-warning/40 bg-warning-soft/30 p-3">
              <div>
                <p className="font-semibold">إضافة خط العيلة قبل التفعيل</p>
                <p className="mt-1 text-xs text-muted-foreground">العميل محجوز من غير خط عيلة. اختار رقم خط مسجل لكل خط ناقص علشان نكمل التفعيل.</p>
              </div>
              {missingFamilyLines.map((s) => (
                <Field key={s.id} label={`خط العيلة / Emerald — ${s.label ? s.label + " · " : ""}${packageLabel(s)}`}>
                  <Input
                    required
                    inputMode="tel"
                    dir="ltr"
                    className="text-start"
                    list="nl-activation-family-groups"
                    autoComplete="off"
                    value={familyNumbers[s.id] ?? ""}
                    onChange={(e) => setFamilyNumbers((current) => ({ ...current, [s.id]: digitsOnly(e.target.value) }))}
                  />
                </Field>
              ))}
              <QueryState query={groupsResult} loading={null}>
                {(lines) => (
                  <>
                    <datalist id="nl-activation-family-groups">
                      {lines.map((group) => <option key={group.id} value={group.group_number}>{group.name}</option>)}
                    </datalist>
                    {lines.length === 0 && (
                      <p className="text-xs text-muted-foreground">
                        مفيش خطوط عيلة مسجلة حاليًا. <Link to="/groups" onClick={() => onOpenChange(false)} className="font-semibold text-primary underline underline-offset-2">أضف خط عيلة من هنا</Link> وبعدها ارجع للتفعيل.
                      </p>
                    )}
                  </>
                )}
              </QueryState>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              إلغاء
            </Button>
            <Button type="submit" disabled={busy || (missingFamilyLines.length > 0 && (groupsLoading || groups.length === 0))}>
              تفعيل
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
