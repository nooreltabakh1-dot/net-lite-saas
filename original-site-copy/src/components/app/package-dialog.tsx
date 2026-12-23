import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Field, Segmented } from "@/components/app/common";
import { useRun } from "@/components/app/use-run";
import type { Package } from "@/lib/data";
import { savePackage, type PackageInput } from "@/lib/actions";
import { digitsWithDecimal } from "@/lib/numeric-input";

const blank = (type: "mobile" | "air"): PackageInput => ({ code: "", name: type === "air" ? "راوتر هوائي" : "العيله", type, size_gb: 0, minutes: 0, price: 0, is_active: true, notes: "" });

/** Add or edit a package. Shared by the packages screen and the public price list. */
export function PackageDialog({ open, onOpenChange, pkg, defaultType, subscribers }: { open: boolean; onOpenChange: (v: boolean) => void; pkg: Package | null; defaultType: "mobile" | "air"; subscribers: number }) {
  const [f, setF] = useState<PackageInput>(blank(defaultType));
  const { run, busy } = useRun();
  useEffect(() => {
    if (!open) return;
    setF(pkg
      ? { code: pkg.code, name: pkg.name, type: pkg.type as "mobile" | "air", size_gb: Number(pkg.size_gb), minutes: Number(pkg.minutes ?? 0), price: Number(pkg.price), is_active: pkg.is_active, notes: pkg.notes }
      : blank(defaultType));
  }, [open, pkg, defaultType]);
  const changed = pkg && (Number(pkg.price) !== f.price || Number(pkg.size_gb) !== f.size_gb || pkg.name !== f.name);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="nl-fast-entry-dialog">
        <DialogHeader>
          <DialogTitle>{pkg ? "تعديل الباقة" : "باقة جديدة"}</DialogTitle>
          {pkg && subscribers > 0 && (
            <DialogDescription>أي تعديل في السعر أو الحجم سيُطبق تلقائيًا على {subscribers} مشترك، وعلى فواتيرهم غير المدفوعة التي لم يحن موعدها.</DialogDescription>
          )}
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!f.name.trim()) return void toast.error("اكتب اسم الباقة");
            if (!(f.price > 0)) return void toast.error("اكتب سعر الباقة");
            const r = await run(() => savePackage(pkg?.id ?? null, f), pkg ? (changed && subscribers ? `تم تحديث الباقة و${subscribers} مشترك` : "تم حفظ الباقة") : "تمت إضافة الباقة", ["packages", "customers", "invoices", "stats", "history"]);
            if (r !== undefined) onOpenChange(false);
          }}
        >
          <Segmented
            value={f.type}
            onChange={(v) => setF({ ...f, type: v })}
            options={[
              { value: "mobile", label: "موبايل" },
              { value: "air", label: "Air (هوائي)" },
            ]}
          />
          <Field label="اسم الباقة">
            <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="الحجم (جيجا)">
              <Input type="number" inputMode="decimal" min={0} value={f.size_gb || ""} onChange={(e) => setF({ ...f, size_gb: Number(digitsWithDecimal(e.target.value)) })} />
            </Field>
            <Field label="الدقائق">
              <Input type="number" inputMode="numeric" min={0} value={f.minutes || ""} onChange={(e) => setF({ ...f, minutes: Number(digitsWithDecimal(e.target.value)) })} />
            </Field>
          </div>
          <Field label="السعر (جنيه)">
            <Input type="number" inputMode="decimal" min={0} value={f.price || ""} onChange={(e) => setF({ ...f, price: Number(digitsWithDecimal(e.target.value)) })} />
          </Field>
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
