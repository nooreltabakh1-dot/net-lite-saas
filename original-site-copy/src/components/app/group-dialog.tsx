import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { Field, Segmented } from "./common";
import { useRun } from "./use-run";
import { saveGroup } from "@/lib/actions";
import type { FamilyGroup } from "@/lib/data";

export function GroupDialog({ open, onOpenChange, group }: { open: boolean; onOpenChange: (v: boolean) => void; group?: FamilyGroup | null }) {
  const [f, setF] = useState({ group_number: "", name: "", kind: "family" as "family" | "emerald", expiry_date: "", notes: "" });
  const { run, busy } = useRun();
  useEffect(() => {
    if (!open) return;
    setF(
      group
        ? { group_number: group.group_number, name: group.name, kind: group.kind as "family" | "emerald", expiry_date: group.expiry_date ?? "", notes: group.notes }
        : { group_number: "", name: "", kind: "family", expiry_date: "", notes: "" },
    );
  }, [open, group]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{group ? "تعديل المجموعة" : "مجموعة جديدة"}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!f.group_number.trim()) return void toast.error("اكتب رقم المجموعة");
            const r = await run(() => saveGroup(group?.id ?? null, { ...f, expiry_date: f.expiry_date || null }), "تم حفظ المجموعة");
            if (r !== undefined) onOpenChange(false);
          }}
        >
          <Segmented
            value={f.kind}
            onChange={(v) => setF({ ...f, kind: v })}
            options={[
              { value: "family", label: "مجموعة عائلية" },
              { value: "emerald", label: "Emerald" },
            ]}
          />
          <Field label="رقم المجموعة (رقم خط العيلة)">
            <Input inputMode="tel" dir="ltr" className="text-start" value={f.group_number} onChange={(e) => setF({ ...f, group_number: e.target.value })} disabled={!!group} />
          </Field>
          <Field label="اسم الخط / صاحب المجموعة">
            <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <Field label="معاد انتهاء الخصم">
            <Input type="date" value={f.expiry_date} onChange={(e) => setF({ ...f, expiry_date: e.target.value })} />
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
