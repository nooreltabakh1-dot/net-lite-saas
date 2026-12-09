import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { LineFields, emptyLine, lineFromSub } from "./line-fields";
import { useRun } from "./use-run";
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
  line?: Subscription | null;
  isVip?: boolean;
}) {
  const [value, setValue] = useState<LineInput>(emptyLine());
  const { run, busy } = useRun();
  useEffect(() => {
    if (open) setValue(line ? lineFromSub(line) : emptyLine());
  }, [open, line]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!value.package_id && !value.price) return void toast.error("اختر باقة أو اكتب السعر");
    const r = await run(
      () => (line ? updateLine(line.id, value) : createLine(customerId, value)),
      line ? "تم تعديل الخط" : "تمت إضافة الخط",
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
