import { lazy, Suspense, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { requirePlatformOwner } from "@/lib/owner-route";
import { useQuery } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, ErrorBox, Num, PageHeader, SectionLoadingSkeleton, Pill, SearchBox, VipCrown } from "@/components/app/common";
import { NativeSelect } from "@/components/app/native-select";
const LineDialog = lazy(() => import("@/components/app/line-dialog").then((module) => ({ default: module.LineDialog })));
import { useShowMore } from "@/components/app/show-more";
import { subscriptionListQuery, packagesQuery, type SubscriptionListLine } from "@/lib/data";
import { money, packageLabel } from "@/lib/rules";
import { useRenewalDays } from "@/lib/tenant-context";
import { normalizeQuery } from "@/lib/search";

export const Route = createFileRoute("/_authenticated/subscriptions")({
  // The subscriptions screen belongs to the platform owner ("الاشتراكات والباقات").
  // A merchant must not reach it by any path: no navigation entry, no dashboard card and
  // no typed URL. Every one of those lands here, and here a merchant goes back to the dashboard.
  beforeLoad: async () => {
    await requirePlatformOwner();
  },
  head: () => ({ meta: [{ title: "الاشتراكات | Net Lite" }, { name: "description", content: "الاشتراكات وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "الاشتراكات | Net Lite" }, { property: "og:description", content: "الاشتراكات وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: Subscriptions,
});

function Subscriptions() {
  const { secondDay } = useRenewalDays();
  const cq = useQuery(subscriptionListQuery());
  const pq = useQuery(packagesQuery());
  const [pkg, setPkg] = useState("all");
  const [day, setDay] = useState("all");
  const [type, setType] = useState("all");
  const [status, setStatus] = useState("active");
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState<{ line: SubscriptionListLine; customerId: string; vip: boolean } | null>(null);

  const rows = useMemo(
    () =>
      (cq.data ?? [])
        .filter((c) => c.status !== "archived")
        .flatMap((c) => c.subscriptions.map((s) => ({ c, s }))),
    [cq.data],
  );
  const filtered = useMemo(() => {
    const q = normalizeQuery(search);
    return rows.filter(({ c, s }) => {
      if (status !== "all" && s.status !== status) return false;
      if (pkg === "none" && s.package_id) return false;
      if (pkg !== "all" && pkg !== "none" && s.package_id !== pkg) return false;
      if (day !== "all" && String(s.renewal_day) !== day) return false;
      if (type !== "all" && s.package_type !== type) return false;
      if (!q) return true;
      return normalizeQuery(c.name).includes(q) || [s.activation_number, s.family_number, s.line_number, s.imei].some((n) => n.includes(q));
    });
  }, [rows, pkg, day, type, status, search]);
  const { visible, more } = useShowMore(filtered, `${pkg}|${day}|${type}|${status}|${search}`);
  const total = filtered.reduce((s, r) => s + Number(r.s.price), 0);

  return (
    <div>
      <PageHeader title="الاشتراكات والباقات" subtitle={`${filtered.length} خط · إجمالي شهري ${money(total)}`} />
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <NativeSelect value={pkg} onChange={(e) => setPkg(e.target.value)}>
            <option value="all">كل الباقات</option>
            {(pq.data ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {packageLabel(p)} — {Number(p.price)}
              </option>
            ))}
            <option value="none">بدون باقة محددة</option>
          </NativeSelect>
          <NativeSelect value={type} onChange={(e) => setType(e.target.value)}>
            <option value="all">كل الأنواع</option>
            <option value="mobile">موبايل</option>
            <option value="air">Air (هوائي)</option>
          </NativeSelect>
          <NativeSelect value={day} onChange={(e) => setDay(e.target.value)}>
            <option value="all">كل مواعيد التجديد</option>
            <option value="1">يوم 1</option>
            <option value={String(secondDay)}>يوم {secondDay}</option>
          </NativeSelect>
          <NativeSelect value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="active">الخطوط النشطة</option>
            <option value="archived">الخطوط الموقوفة</option>
            <option value="all">الكل</option>
          </NativeSelect>
        </div>
        <SearchBox value={search} onChange={setSearch} placeholder="ابحث باسم العميل أو رقم التفعيل أو العيلة..." />
        {cq.isLoading ? (
          <SectionLoadingSkeleton rows={4} />
        ) : cq.error ? (
          <ErrorBox error={cq.error} onRetry={() => cq.refetch()} />
        ) : filtered.length === 0 ? (
          <EmptyState title="لا توجد اشتراكات مطابقة" />
        ) : (
          <div className="grid gap-2 md:grid-cols-2">
            {visible.map(({ c, s }) => (
              <Card key={s.id} className="flex items-center justify-between gap-3 p-3">
                <Link to="/customers/$id" params={{ id: c.id }} className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 truncate font-semibold">
                    {c.is_vip && <VipCrown />}
                    {c.name}
                    {s.label && <span className="text-sm font-normal text-muted-foreground">· {s.label}</span>}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {packageLabel(s)} · {money(s.price)} · يوم {s.renewal_day}
                    {s.activation_number && <> · <Num>{s.activation_number}</Num></>}
                  </p>
                  <div className="mt-1 flex gap-1">
                    {s.package_type === "air" && <Pill tone="info">Air</Pill>}
                    {c.status === "reserved" && <Pill tone="info">محجوز</Pill>}
                    {s.status === "archived" && <Pill>موقوف</Pill>}
                  </div>
                </Link>
                <Button variant="ghost" size="icon" onClick={() => setEdit({ line: s, customerId: c.id, vip: c.is_vip })} aria-label="تعديل الاشتراك">
                  <Pencil />
                </Button>
              </Card>
            ))}
          </div>
        )}
        {more}
      </div>
      {edit && (
        <Suspense fallback={null}>
          <LineDialog open={!!edit} onOpenChange={(v) => !v && setEdit(null)} customerId={edit.customerId} line={edit.line} isVip={edit.vip} />
        </Suspense>
      )}
    </div>
  );
}
