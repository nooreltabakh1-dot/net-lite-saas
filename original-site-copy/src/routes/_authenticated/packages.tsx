import { useEffect, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Layers, Megaphone, Pencil, Plus, Power, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PackageDialog } from "@/components/app/package-dialog";
import { Card, EmptyState, ErrorBox, Loading, Num, PageHeader, Pill, Segmented } from "@/components/app/common";
import { ConfirmDialog } from "@/components/app/confirm";
import { useRun } from "@/components/app/use-run";
import { packageSubscriberCountsQuery, packagesQuery, type Package } from "@/lib/data";
import { deletePackage, savePackage } from "@/lib/actions";
import { money, packageLabel } from "@/lib/rules";
import { digitsWithDecimal } from "@/lib/numeric-input";

export const Route = createFileRoute("/_authenticated/packages")({
  head: () => ({ meta: [{ title: "إعدادات الباقات والأسعار | Net Lite" }, { name: "description", content: "إعدادات الباقات والأسعار وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "إعدادات الباقات والأسعار | Net Lite" }, { property: "og:description", content: "إعدادات الباقات والأسعار وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: PackagesPage,
});

function PackagesPage() {
  const navigate = useNavigate();
  const pq = useQuery(packagesQuery());
  const cq = useQuery(packageSubscriberCountsQuery());
  const [tab, setTab] = useState<"mobile" | "air">("mobile");
  const [dlg, setDlg] = useState<{ open: boolean; pkg: Package | null }>({ open: false, pkg: null });
  const [del, setDel] = useState<Package | null>(null);
  const { run, busy } = useRun();

  const counts = cq.data ?? {};
  const all = pq.data ?? [];
  const list = all.filter((p) => p.type === tab);

  return (
    <div>
      <PageHeader
        title="الباقات والأسعار"
        icon={<Layers className="size-6" />}
        action={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void navigate({ to: "/price-list" })}
              aria-label="لينك الباقات"
              title="لينك الباقات"
              className="nl-new-customer-button flex size-11 items-center justify-center rounded-full text-white"
            >
              <Megaphone className="size-5" />
            </button>
            <Button className="nl-new-customer-button h-11 rounded-full px-5 text-white" onClick={() => setDlg({ open: true, pkg: null })}>
              <span>باقة جديدة</span>
              <Plus className="size-5" />
            </Button>
          </div>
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
                      <Users className="size-4" /> {counts[p.id] ?? 0} مشترك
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
                        () => savePackage(p.id, { code: p.code, name: p.name, type: p.type as "mobile" | "air", size_gb: Number(p.size_gb), minutes: Number(p.minutes ?? 0), price: Number(p.price), is_active: !p.is_active, notes: p.notes }),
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
      <PackageDialog open={dlg.open} onOpenChange={(v) => setDlg((s) => ({ ...s, open: v }))} pkg={dlg.pkg} defaultType={tab} subscribers={dlg.pkg ? counts[dlg.pkg.id] ?? 0 : 0} />
      <ConfirmDialog
        open={!!del}
        onOpenChange={(v) => !v && setDel(null)}
        destructive
        title="حذف الباقة؟"
        description={del && (counts[del.id] ?? 0) > 0 ? `عليها ${counts[del.id]} مشترك. سيحتفظون بسعرهم الحالي لكن لن تُحدّث أسعارهم تلقائيًا بعد الحذف. الأفضل إيقافها بدل حذفها.` : "سيتم حذف الباقة نهائيًا."}
        confirmLabel="حذف"
        onConfirm={async () => {
          if (del) await run(() => deletePackage(del.id), "تم حذف الباقة", ["packages", "customers"]);
        }}
      />
    </div>
  );
}
