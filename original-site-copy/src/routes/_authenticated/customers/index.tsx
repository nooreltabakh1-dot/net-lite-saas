import { lazy, Suspense, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorBox, Loading, PageHeader, SearchBox, Segmented } from "@/components/app/common";
import { CustomerCard } from "@/components/app/customer-card";
const CustomerDialog = lazy(() => import("@/components/app/customer-dialog").then((module) => ({ default: module.CustomerDialog })));
import { usePaymentMap } from "@/components/app/use-payment-map";
import { useShowMore } from "@/components/app/show-more";
import { activeCustomerListQuery } from "@/lib/data";
import { customerMatches } from "@/lib/search";

export const Route = createFileRoute("/_authenticated/customers/")({
  head: () => ({ meta: [{ title: "العملاء | Net Lite" }, { name: "description", content: "العملاء وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "العملاء | Net Lite" }, { property: "og:description", content: "العملاء وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: CustomersPage,
});

type Tab = "active" | "d1" | "d15" | "vip";

function CustomersPage() {
  const q = useQuery(activeCustomerListQuery());
  // Prioritize the customer directory; load invoice-derived badges after the list is ready.
  const pay = usePaymentMap(q.data !== undefined);
  const [tab, setTab] = useState<Tab>("active");
  const [search, setSearch] = useState("");
  const [add, setAdd] = useState(false);

  const active = useMemo(() => (q.data ?? []).filter((c) => c.status === "active"), [q.data]);
  const list = useMemo(() => {
    let l = active;
    if (tab === "d1") l = l.filter((c) => c.subscriptions.some((s) => s.status === "active" && s.renewal_day === 1));
    if (tab === "d15") l = l.filter((c) => c.subscriptions.some((s) => s.status === "active" && s.renewal_day === 15));
    if (tab === "vip") l = l.filter((c) => c.is_vip);
    return l.filter((c) => customerMatches(c, search));
  }, [active, tab, search]);
  const { visible, more } = useShowMore(list, `${tab}|${search}`);

  const count = (f: (c: (typeof active)[number]) => boolean) => active.filter(f).length;

  return (
    <div>
      <PageHeader
        title="العملاء"
        subtitle={`${active.length} عميل نشط`}
        action={
          <Button
            className="h-11 rounded-full bg-black px-4 text-white hover:bg-black/90 dark:bg-black dark:text-white"
            onClick={() => setAdd(true)}
            aria-label="عميل جديد"
          >
            <span>عميل جديد</span>
            <Plus className="size-5" />
          </Button>
        }
      />
      <div className="space-y-3">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "active", label: "النشطون" },
            { value: "d1", label: "تجديد 1", count: count((c) => c.subscriptions.some((s) => s.status === "active" && s.renewal_day === 1)) },
            { value: "d15", label: "تجديد 15", count: count((c) => c.subscriptions.some((s) => s.status === "active" && s.renewal_day === 15)) },
            { value: "vip", label: "VIP" },
          ]}
        />
        <div className="nl-customer-search">
          <SearchBox value={search} onChange={setSearch} placeholder="ابحث بالاسم أو رقم التفعيل أو العيلة أو واتساب..." />
        </div>
        {q.isLoading ? (
          <Loading />
        ) : q.error ? (
          <ErrorBox error={q.error} onRetry={() => q.refetch()} />
        ) : list.length === 0 ? (
          <EmptyState
            title={search ? "لا توجد نتائج" : "لا يوجد عملاء هنا بعد"}
            hint={search ? "جرّب رقمًا أو اسمًا آخر" : "ابدأ بإضافة أول عميل أو استورد بياناتك القديمة من الإعدادات."}
            action={!search && <Button className="rounded-full bg-black text-white hover:bg-black/90 dark:bg-black dark:text-white" onClick={() => setAdd(true)}><span>عميل جديد</span><Plus className="size-4" /></Button>}
          />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {visible.map((c) => (
              <CustomerCard key={c.id} c={c} payment={pay(c.id)} glass />
            ))}
          </div>
        )}
        {more}
      </div>
      {add && (
        <Suspense fallback={null}>
          <CustomerDialog open={add} onOpenChange={setAdd} showStatusSelector={false} />
        </Suspense>
      )}
    </div>
  );
}
