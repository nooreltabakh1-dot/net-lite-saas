import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "./common";
import { NativeSelect } from "./native-select";
import { packagesQuery, type Subscription } from "@/lib/data";
import { FamilyLinePicker } from "./family-line-picker";
import type { LineInput } from "@/lib/actions";
import { invoiceDayFor, packageLabel } from "@/lib/rules";
import { useRenewalDays } from "@/lib/tenant-context";
import { digitsOnly } from "@/lib/numeric-input";

export function emptyLine(): LineInput {
  return {
    package_id: null,
    package_type: "mobile",
    package_name: "",
    size_gb: 0,
    price: 0,
    label: "",
    activation_number: "",
    line_number: "",
    imei: "",
    family_number: "",
    activation_date: null,
    renewal_day: 1,
    notes: "",
  };
}

export function lineFromSub(s: Pick<Subscription, "package_id" | "package_type" | "package_name" | "size_gb" | "price" | "label" | "activation_number" | "line_number" | "imei" | "family_number" | "activation_date" | "renewal_day" | "notes">): LineInput {
  return {
    package_id: s.package_id,
    package_type: s.package_type as "mobile" | "air",
    package_name: s.package_name,
    size_gb: Number(s.size_gb),
    price: Number(s.price),
    label: s.label,
    activation_number: s.activation_number,
    line_number: s.line_number,
    imei: s.imei,
    family_number: s.family_number,
    activation_date: s.activation_date,
    renewal_day: (s.renewal_day === 15 || s.renewal_day === 16 ? s.renewal_day : 1) as 1 | 15 | 16,
    notes: s.notes,
  };
}

export function LineFields({ value, onChange, showLabel, showRenewalDay = true, familyRequired = true }: { value: LineInput; onChange: (v: LineInput) => void; showLabel?: boolean; showRenewalDay?: boolean; familyRequired?: boolean }) {
  const { data: packages = [], error: packagesError } = useQuery(packagesQuery());
  const { secondDay } = useRenewalDays();
  const set = (patch: Partial<LineInput>) => onChange({ ...value, ...patch });
  const isAir = value.package_type === "air";

  const qc = useQueryClient();
  const [draft, setDraft] = useState({ name: "", size_gb: "", price: "" });
  // A merchant who was just approved has no packages, and the package is
  // required. Let them create the first one here instead of sending them to
  // another page and losing everything they typed in this form.
  const createFirstPackage = useMutation({
    mutationFn: async () => {
      const name = draft.name.trim();
      if (!name) throw new Error("اكتب اسم الباقة");
      const { data, error } = await supabase
        .from("packages")
        .insert({
          code: "",
          name,
          type: "mobile",
          size_gb: Number(draft.size_gb) || 0,
          price: Number(draft.price) || 0,
          is_active: true,
          notes: "",
        })
        .select("id,name,type,size_gb,price")
        .single();
      if (error) throw new Error(error.message);
      return data as { id: string; name: string; type: string; size_gb: number; price: number };
    },
    onSuccess: async (created) => {
      await qc.invalidateQueries({ queryKey: ["packages"] });
      set({
        package_id: created.id,
        package_type: created.type as "mobile" | "air",
        package_name: created.name,
        size_gb: Number(created.size_gb),
        price: Number(created.price),
      });
      setDraft({ name: "", size_gb: "", price: "" });
      toast.success("تمت إضافة الباقة واختيارها");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "تعذر إضافة الباقة"),
  });

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Field label="الباقة *">
          <NativeSelect
            required
            value={value.package_id ?? ""}
            onChange={(e) => {
              const p = packages.find((x) => x.id === e.target.value);
              if (!p) return set({ package_id: null });
              set({
                package_id: p.id,
                package_type: p.type as "mobile" | "air",
                package_name: p.name,
                size_gb: Number(p.size_gb),
                price: Number(p.price),
              });
            }}
          >
            <option value="">— اختر باقة —</option>
            {packages
              .filter((p) => p.is_active || p.id === value.package_id)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.type === "air" ? "Air · " : ""}
                  {packageLabel(p)} — {Number(p.price)} جنيه
                </option>
              ))}
          </NativeSelect>
        </Field>
        {packagesError ? (
          <p className="mt-1 text-xs text-destructive">تعذر تحميل الباقات. أغلق النافذة وحاول مرة أخرى.</p>
        ) : null}
        {!packagesError && !packages.length && (
          <div className="mt-2 space-y-2 rounded-xl border border-dashed p-2">
            <p className="text-xs text-muted-foreground">مفيش باقات لسه — اعمل أول باقة هنا وهتتختار لوحدها:</p>
            <div className="grid gap-2 sm:grid-cols-3">
              <Input placeholder="اسم الباقة" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              <Input placeholder="الجيجا" inputMode="numeric" value={draft.size_gb} onChange={(e) => setDraft({ ...draft, size_gb: digitsOnly(e.target.value) })} />
              <Input placeholder="السعر (جنيه)" inputMode="numeric" value={draft.price} onChange={(e) => setDraft({ ...draft, price: digitsOnly(e.target.value) })} />
            </div>
            <Button type="button" size="sm" variant="outline" disabled={createFirstPackage.isPending} onClick={() => createFirstPackage.mutate()}>
              {createFirstPackage.isPending ? "جارٍ الإضافة..." : "أضف الباقة واستخدمها"}
            </Button>
          </div>
        )}
      </div>
      {showRenewalDay && <Field label="موعد التجديد *">
        <NativeSelect required value={value.renewal_day} onChange={(e) => set({ renewal_day: Number(e.target.value) === secondDay ? secondDay : 1 })}>
          <option value={1}>يوم 1 (الفاتورة تنزل يوم 28)</option>
          <option value={secondDay}>يوم {secondDay} (الفاتورة تنزل يوم {invoiceDayFor(secondDay)})</option>
        </NativeSelect>
      </Field>}
      <Field label="رقم التفعيل *">
        <Input required inputMode="tel" dir="ltr" className="text-start" value={value.activation_number} onChange={(e) => set({ activation_number: digitsOnly(e.target.value) })} />
      </Field>
      <Field
        label={`خط العيلة / Emerald ${familyRequired ? "*" : "(اختياري)"}`}
        hint="اختر من خطوط العيلة المسجلة، أو اكتب رقمًا جديدًا لإضافته."
      >
        <FamilyLinePicker value={value.family_number} onChange={(v) => set({ family_number: v })} />
      </Field>
      {isAir && (
        <Field label="IMEI">
          <Input inputMode="numeric" dir="ltr" className="text-start" value={value.imei} onChange={(e) => set({ imei: digitsOnly(e.target.value) })} />
        </Field>
      )}
      {showLabel && (
        <Field label="اسم الخط (اختياري)" hint="مثلاً: خط الأب، خط 2">
          <Input value={value.label} onChange={(e) => set({ label: e.target.value })} />
        </Field>
      )}
      <div className="sm:col-span-2">
        <Field label="ملاحظات الخط">
          <Textarea rows={2} value={value.notes} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
      </div>
    </div>
  );
}
