import { useState, useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorBox, PageHeader, SectionLoadingSkeleton, SearchBox, Segmented } from "@/components/app/common";
import { CustomerCard } from "@/components/app/customer-card";
import { CustomerDialog } from "@/components/app/customer-dialog";
import { usePaymentMap } from "@/components/app/use-payment-map";

import { activeCustomerListQuery, activeCustomerDirectoryCountsQuery } from "@/lib/data";

export const Route = createFileRoute("/_authenticated/customers/")({
  head: () => ({ meta: [{ title: "العملاء | Net Lite" }, { name: "description", content: "العملاء وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "العملاء | Net Lite" }, { property: "og:description", content: "العملاء وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: CustomersPage,
});

type Tab = "active" | "d1" | "d15" | "vip";

function CustomersPage() {
  const [tab, setTab] = useState<Tab>("active");
  const [search, setSearch] = useState("");
  const [add, setAdd] = useState(false);
  const [cursor, setCursor] = useState<{ created_at: string; id: string } | null>(null);
  const [previousCursors, setPreviousCursors] = useState<Array<{ created_at: string; id: string } | null>>([]);
  useEffect(() => { setCursor(null); setPreviousCursors([]); }, [tab, search]);
  const q = useQuery(activeCustomerListQuery({ tab, search, cursor, pageSize: 30 }));
  const countsQuery = useQuery(activeCustomerDirectoryCountsQuery());
  const pay = usePaymentMap(q.data !== undefined);
  const rows = q.data?.rows ?? [];
  const counts = countsQuery.data;
  const goNext = () => {
    const last = rows[rows.length - 1];
    if (!last || !q.data?.has_more) return;
    setPreviousCursors(current => [...current, cursor]);
    setCursor({ created_at: last.created_at, id: last.id });
  };
  const goPrevious = () => {
    if (!previousCursors.length) return;
    setCursor(previousCursors[previousCursors.length - 1] ?? null);
    setPreviousCursors(current => current.slice(0, -1));
  };
  return (
    <div>
      <PageHeader title="العملاء" subtitle={counts ? `${counts.active} عميل نشط` : "العملاء النشطون"} action={<Button className="nl-new-customer-button h-11 rounded-full px-5 text-white" onClick={() => setAdd(true)} aria-label="عميل جديد"><span>عميل جديد</span><Plus className="size-5" /></Button>} />
      <div className="space-y-3">
        <Segmented value={tab} onChange={setTab} options={[
          { value: "active", label: "النشطون", count: counts?.active },
          { value: "d1", label: "تجديد 1", count: counts?.renewal_1 },
          { value: "d15", label: "تجديد 15", count: counts?.renewal_15 },
          { value: "vip", label: "VIP", count: counts?.vip },
        ]} />
        <div className="nl-customer-search"><SearchBox value={search} onChange={setSearch} placeholder="ابحث بالاسم أو رقم التفعيل أو العيلة أو واتساب..." /></div>
        {q.isLoading ? <SectionLoadingSkeleton rows={4} /> : q.error ? <ErrorBox error={q.error} onRetry={() => q.refetch()} /> : rows.length === 0 ? (
          <EmptyState title={search ? "لا توجد نتائج" : "لا يوجد عملاء هنا بعد"} hint={search ? "جرّب رقمًا أو اسمًا آخر" : "ابدأ بإضافة أول عميل أو استورد بياناتك القديمة من الإعدادات."} action={!search && <Button className="nl-new-customer-button rounded-full px-5 text-white" onClick={() => setAdd(true)}><span>عميل جديد</span><Plus className="size-4" /></Button>} />
        ) : (
          <>
            <div className="grid gap-3 md:grid-cols-2">{rows.map(customer => <CustomerCard key={customer.id} c={customer} payment={pay(customer.id)} glass />)}</div>
            <div className="flex items-center justify-between gap-3 py-2">
              <Button variant="outline" disabled={previousCursors.length === 0} onClick={goPrevious}>السابق</Button>
              <span className="text-xs text-muted-foreground">عرض {rows.length} عميلًا في الصفحة</span>
              <Button variant="outline" disabled={!q.data?.has_more} onClick={goNext}>التالي</Button>
            </div>
          </>
        )}
      </div>
      <CustomerDialog open={add} onOpenChange={setAdd} showStatusSelector={false} />
    </div>
  );
}
