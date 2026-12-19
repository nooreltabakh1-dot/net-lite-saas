import { useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Layers, Pencil, Plus, Power, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Card, EmptyState, ErrorBox, Field, Loading, Num, PageHeader, Pill, Segmented } from "@/components/app/common";
import { ConfirmDialog } from "@/components/app/confirm";
import { useRun } from "@/components/app/use-run";
import { packageSubscriberCountsQuery, packagesQuery, type Package } from "@/lib/data";
import { deletePackage, savePackage, type PackageInput } from "@/lib/actions";
import { money, packageLabel } from "@/lib/rules";

export const Route = createFileRoute("/_authenticated/packages")({
  head: () => ({ meta: [{ title: "إعدادات الباقات والأسعار | Net Lite" }, { name: "description", content: "إعدادات الباقات والأسعار وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "إعدادات الباقات والأسعار | Net Lite" }, { property: "og:description", content: "إعدادات الباقات والأسعار وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: PackagesPage,
});

const blank = (type: "mobile" | "air"): PackageInput => ({ code: "", name: type === "air" ? "راوتر هوائي" : "العيله", type, size_gb: 0, price: 0, is_active: true, notes: "" });

function PackageDialog({ open, onOpenChange, pkg, defaultType, subscribers }: { open: boolean; onOpenChange: (v: boolean) => void; pkg: Package | null; defaultType: "mobile" | "air"; subscribers: number }) {
  const [f, setF] = useState<PackageInput>(blank(defaultType));
  const { run, busy } = useRun();
  useEffect(() => {
    if (!open) return;
    setF(pkg ? { code: pkg.code, name: pkg.name, type: pkg.type as "mobile" | "air", size_gb: Number(pkg.size_gb), price: Number(pkg.price), is_active: pkg.is_active, notes: pkg.notes } : blank(defaultType));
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
              <Input type="number" inputMode="decimal" min={0} value={f.size_gb || ""} onChange={(e) => setF({ ...f, size_gb: Number(e.target.value) })} />
            </Field>
            <Field label="السعر (جنيه)">
              <Input type="number" inputMode="decimal" min={0} value={f.price || ""} onChange={(e) => setF({ ...f, price: Number(e.target.value) })} />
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

function PackagesPage() {
  const pq = useQuery(packagesQuery());
  const cq = useQuery(packageSubscriberCountsQuery());
  const [tab, setTab] = useState<"mobile" | "air">("mobile");
  const [dlg, setDlg] = useState<{ open: boolean; pkg: Package | null }>({ open: false, pkg: null });
  const [del, setDel] = useState<Package | null>(null);
  const { run, busy } = useRun();

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of cq.data ?? []) {
      for (const s of c.subscriptions) if (s.package_id && s.status === "active") m.set(s.package_id, (m.get(s.package_id) ?? 0) + 1);
    }
    return m;
  }, [cq.data]);
  const all = pq.data ?? [];
  const list = all.filter((p) => p.type === tab);

  return (
    <div>
      <PageHeader
        title="الباقات والأسعار"
        icon={<Layers className="size-6" />}
        action={
          <Button className="nl-new-customer-button h-11 rounded-full px-5 text-white" onClick={() => setDlg({ open: true, pkg: null })}>
            <span>باقة جديدة</span>
            <Plus className="size-5" />
          </Button>
        }
      />
      <div className="space-y-3">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "mobile", label: "باقات الموبايل", count: all.filter((p) => p.type === "mobile").length },
            { value: "air", label: "باقات Air", count: all.filter((p) => p.type === "air").length },
          ]}
        />
        {pq.isLoading ? (
          <Loading />
        ) : pq.error ? (
          <ErrorBox error={pq.error} onRetry={() => pq.refetch()} />
        ) : list.length === 0 ? (
          <EmptyState title="لا توجد باقات" hint="أضف باقاتك وأسعارها لتظهر عند إضافة العملاء." />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {list.map((p) => (
              <Card key={p.id} className={p.is_active ? "" : "opacity-60"}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="flex items-center gap-2 text-lg font-bold">
                      {packageLabel(p)}
                      <Pill tone="info">{p.type === "air" ? "Air" : "موبايل"}</Pill>
                      {!p.is_active && <Pill>موقوفة</Pill>}
                    </p>
                    {p.code && <Num className="text-xs text-muted-foreground">{p.code}</Num>}
                    <p className="mt-1 flex items-center gap-1 text-sm text-muted-foreground">
                      <Users className="size-4" /> {counts.get(p.id) ?? 0} مشترك
                    </p>
                  </div>
                  <div className="text-end">
                    <p className="text-lg font-bold">{money(p.price)}</p>
                    <p className="text-sm text-muted-foreground">{Number(p.size_gb)} جيجا</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => setDlg({ open: true, pkg: p })}>
                    <Pencil /> تعديل
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      run(
                        () => savePackage(p.id, { code: p.code, name: p.name, type: p.type as "mobile" | "air", size_gb: Number(p.size_gb), price: Number(p.price), is_active: !p.is_active, notes: p.notes }),
                        p.is_active ? "تم إيقاف الباقة" : "تم تفعيل الباقة",
                        ["packages", "customers"],
                      )
                    }
                  >
                    <Power /> {p.is_active ? "إيقاف" : "تفعيل"}
                  </Button>
                  <Button size="sm" variant="destructive-outline" onClick={() => setDel(p)}>
                    <Trash2 /> حذف
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
      <PackageDialog open={dlg.open} onOpenChange={(v) => setDlg((s) => ({ ...s, open: v }))} pkg={dlg.pkg} defaultType={tab} subscribers={dlg.pkg ? counts.get(dlg.pkg.id) ?? 0 : 0} />
      <ConfirmDialog
        open={!!del}
        onOpenChange={(v) => !v && setDel(null)}
        destructive
        title="حذف الباقة؟"
        description={del && (counts.get(del.id) ?? 0) > 0 ? `عليها ${counts.get(del.id)} مشترك. سيحتفظون بسعرهم الحالي لكن لن تُحدّث أسعارهم تلقائيًا بعد الحذف. الأفضل إيقافها بدل حذفها.` : "سيتم حذف الباقة نهائيًا."}
        confirmLabel="حذف"
        onConfirm={async () => {
          if (del) await run(() => deletePackage(del.id), "تم حذف الباقة", ["packages", "customers"]);
        }}
      />
    </div>
  );
}
