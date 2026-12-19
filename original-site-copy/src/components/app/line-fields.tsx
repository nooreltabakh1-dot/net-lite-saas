import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "./common";
import { NativeSelect } from "./native-select";
import { groupsQuery, packagesQuery, type Subscription } from "@/lib/data";
import type { LineInput } from "@/lib/actions";
import { packageLabel } from "@/lib/rules";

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
    renewal_day: (s.renewal_day === 15 ? 15 : 1) as 1 | 15,
    notes: s.notes,
  };
}

export function LineFields({ value, onChange, showLabel, showRenewalDay = true, familyRequired = true }: { value: LineInput; onChange: (v: LineInput) => void; showLabel?: boolean; showRenewalDay?: boolean; familyRequired?: boolean }) {
  const { data: packages = [] } = useQuery(packagesQuery());
  const { data: groups = [] } = useQuery(groupsQuery());
  const set = (patch: Partial<LineInput>) => onChange({ ...value, ...patch });
  const isAir = value.package_type === "air";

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
        {!packages.length && (
          <p className="mt-1 text-xs text-warning">لا توجد باقات بعد — أضف الباقات من صفحة الباقات والأسعار.</p>
        )}
      </div>
      {showRenewalDay && <Field label="موعد التجديد *">
        <NativeSelect required value={value.renewal_day} onChange={(e) => set({ renewal_day: Number(e.target.value) === 15 ? 15 : 1 })}>
          <option value={1}>يوم 1 (الفاتورة تنزل يوم 28)</option>
          <option value={15}>يوم 15 (الفاتورة تنزل يوم 12)</option>
        </NativeSelect>
      </Field>}
      <Field label="رقم التفعيل *">
        <Input required inputMode="tel" dir="ltr" className="text-start" value={value.activation_number} onChange={(e) => set({ activation_number: e.target.value })} />
      </Field>
      <Field
        label={`خط العيلة / Emerald ${familyRequired ? "*" : "(اختياري)"}`}
        hint={!familyRequired && !value.family_number.trim()
          ? "يمكن إضافة خط العيلة عند تفعيل الحجز."
          : value.family_number.trim() && !groups.some((g) => g.group_number === value.family_number.trim())
            ? "اختار رقم موجود بالفعل في قسم خطوط العيلة."
            : "اضغط على الحقل لاختيار خط مسجل، أو اكتب الرقم للبحث عنه."}
      >
        <Input
          required={familyRequired}
          inputMode="tel"
          dir="ltr"
          className="text-start"
          list="nl-groups"
          autoComplete="off"
          value={value.family_number}
          onChange={(e) => set({ family_number: e.target.value })}
        />
        <datalist id="nl-groups">
          {groups.map((g) => (
            <option key={g.id} value={g.group_number}>
              {g.name}
            </option>
          ))}
        </datalist>
      </Field>
      {isAir && (
        <Field label="IMEI">
          <Input inputMode="numeric" dir="ltr" className="text-start" value={value.imei} onChange={(e) => set({ imei: e.target.value })} />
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
