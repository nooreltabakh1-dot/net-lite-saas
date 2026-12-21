import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { LineFields, emptyLine, lineFromSub } from "./line-fields";
import { useRun } from "./use-run";
import { useRenewalDays } from "@/lib/tenant-context";
import { createLine, updateLine, type LineInput } from "@/lib/actions";
import type { Subscription } from "@/lib/data";

export function LineDialog({
  open,
  onOpenChange,
  customerId,
  line,
  isVip,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  customerId: string;
  line?: Pick<Subscription, "package_id" | "package_type" | "package_name" | "size_gb" | "price" | "label" | "activation_number" | "line_number" | "imei" | "family_number" | "activation_date" | "renewal_day" | "notes"> | null;
  isVip?: boolean;
}) {
  const [value, setValue] = useState<LineInput>(emptyLine());
  const { days } = useRenewalDays();
  const { run, busy } = useRun();
  useEffect(() => {
    if (open) setValue(line ? lineFromSub(line) : emptyLine());
  }, [open, line]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!value.package_id) return void toast.error("اختر الباقة أولاً");
    if (!value.activation_number.trim()) return void toast.error("رقم التفعيل مطلوب");
    if (!value.family_number.trim()) return void toast.error("رقم المجموعة العائلية / Emerald مطلوب");
    if (!days.includes(value.renewal_day)) return void toast.error(`حدد موعد التجديد يوم ${days.join(" أو ")}`);
    const r = await run(
      () => (line ? updateLine(customerId, line.id, value) : createLine(customerId, value)),
      line ? "تم تعديل الخط" : "تمت إضافة الخط",
      ["customers", "stats"],
    );
    if (r !== undefined) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{line ? "تعديل الاشتراك" : "إضافة اشتراك / خط"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <LineFields value={value} onChange={setValue} showLabel={isVip || !!line?.label} />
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
