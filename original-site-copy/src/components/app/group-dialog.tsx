import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { Field } from "./common";
import { DateInput } from "./date-input";
import { useRun } from "./use-run";
import { saveGroup } from "@/lib/actions";
import { familyDiscountExpiryLabel } from "@/lib/rules";
import { useRenewalDays } from "@/lib/tenant-context";
import type { FamilyGroup } from "@/lib/data";
import { digitsOnly } from "@/lib/numeric-input";

export function GroupDialog({ open, onOpenChange, group, onSaved }: { open: boolean; onOpenChange: (v: boolean) => void; group?: FamilyGroup | null; onSaved?: (groupNumber: string) => void }) {
  const [f, setF] = useState({ group_number: "", name: "", kind: "family" as "family" | "emerald", expiry_date: "", my_etisalat_number: "", notes: "", capacity_gb: "200", customer_limit: "" });
  const { run, busy } = useRun();
  const { isWe } = useRenewalDays();
  useEffect(() => {
    if (!open) return;
    setF(
      group
        ? {
            group_number: group.group_number,
            name: group.name,
            kind: "family",
            expiry_date: group.expiry_date ?? "",
            my_etisalat_number: group.my_etisalat_number ?? "",
            notes: group.notes,
            capacity_gb: String(Number(group.capacity_gb) > 0 ? Number(group.capacity_gb) : 200),
            customer_limit: group.customer_limit ? String(group.customer_limit) : "",
          }
        : { group_number: "", name: "", kind: "family", expiry_date: "", my_etisalat_number: "", notes: "", capacity_gb: "200", customer_limit: "" },
    );
  }, [open, group]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="nl-fast-entry-dialog">
        <DialogHeader>
          <DialogTitle>{group ? "تعديل خط العائله" : "خط عائله جديد"}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!f.group_number.trim()) return void toast.error("اكتب رقم خط العائله");
            if (!(Number(f.capacity_gb) > 0)) return void toast.error("اكتب سعة الخط بالجيجا");
            const nextNumber = f.group_number.trim();
            if (group && nextNumber !== group.group_number) {
              const confirmed = window.confirm(
                "تحذير: أنت على وشك تغيير رقم خط العائلة الأساسي. سيتم تحديث الرقم تلقائيًا في كل خطوط العملاء المرتبطة بهذه المجموعة، مع الاحتفاظ بالمجموعة والعملاء والاشتراكات كما هي. هل تريد المتابعة؟",
              );
              if (!confirmed) return;
            }
            const r = await run(() => saveGroup(group?.id ?? null, { ...f, group_number: nextNumber, expiry_date: f.expiry_date || null }), "تم حفظ المجموعة", ["groups", "customers", "group-members"]);
            if (r !== undefined) {
              onSaved?.(nextNumber);
              onOpenChange(false);
            }
          }}
        >
          <Field label="اسم الخط / صاحب خط العائله">
            <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <Field label="رقم خط العائله">
            <Input inputMode="tel" dir="ltr" className="text-start" value={f.group_number} onChange={(e) => setF({ ...f, group_number: digitsOnly(e.target.value) })} />
          </Field>
          <Field label="الرقم المربوط به ماي اتصالات">
            <Input inputMode="tel" dir="ltr" className="text-start" value={f.my_etisalat_number} onChange={(e) => setF({ ...f, my_etisalat_number: digitsOnly(e.target.value) })} placeholder="01xxxxxxxxx" />
          </Field>
          <Field label={familyDiscountExpiryLabel(isWe)}>
            <DateInput value={f.expiry_date} onValueChange={(iso) => setF({ ...f, expiry_date: iso })} title={familyDiscountExpiryLabel(isWe)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="سعة الخط (جيجا)">
              <Input inputMode="numeric" dir="ltr" className="text-start" value={f.capacity_gb} onChange={(e) => setF({ ...f, capacity_gb: digitsOnly(e.target.value) })} placeholder="200" />
            </Field>
            <Field label="عدد العملاء على الخط">
              <Input inputMode="numeric" dir="ltr" className="text-start" value={f.customer_limit} onChange={(e) => setF({ ...f, customer_limit: digitsOnly(e.target.value) })} placeholder="اختياري" />
            </Field>
          </div>
          <Field label="ملاحظات">
            <Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              إلغاء
            </Button>
            <Button type="submit" disabled={busy}>
              حفظ
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
