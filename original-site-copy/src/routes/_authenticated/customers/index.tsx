import { useState, useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorBox, PageHeader, SectionLoadingSkeleton, SearchBox, Segmented } from "@/components/app/common";
import { CustomerCard } from "@/components/app/customer-card";
import { CustomerDialog } from "@/components/app/customer-dialog";
import { usePaymentMap } from "@/components/app/use-payment-map";

import { activeCustomerListQuery, activeCustomerDirectoryCountsQuery, packagesQuery, familyLineDirectoryQuery, type ActiveCustomerPage } from "@/lib/data";
import { useRenewalDays } from "@/lib/tenant-context";

export const Route = createFileRoute("/_authenticated/customers/")({
  head: () => ({ meta: [{ title: "العملاء | Net Lite" }, { name: "description", content: "العملاء وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "العملاء | Net Lite" }, { property: "og:description", content: "العملاء وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: CustomersPage,
});

type Tab = "active" | "d1" | "d15" | "vip";

function CustomersPage() {
  const queryClient = useQueryClient();
  useEffect(() => {
    void Promise.all([queryClient.prefetchQuery(packagesQuery()), queryClient.prefetchQuery(familyLineDirectoryQuery())]);
  }, [queryClient]);
  const [tab, setTab] = useState<Tab>("active");
  const [search, setSearch] = useState("");
  const [add, setAdd] = useState(false);
  const [cursor, setCursor] = useState<{ created_at: string; id: string } | null>(null);
  const [loadedRows, setLoadedRows] = useState<ActiveCustomerPage["rows"]>([]);
  const [hasMore, setHasMore] = useState(false);
  useEffect(() => {
    setCursor(null);
    setLoadedRows([]);
    setHasMore(false);
  }, [tab, search]);

  const { days, secondDay } = useRenewalDays();
  const q = useQuery(activeCustomerListQuery({ tab, search, cursor, pageSize: 30, renewalDays: days }));
  const countsQuery = useQuery(activeCustomerDirectoryCountsQuery());
  const { paymentState: pay, error: paymentError } = usePaymentMap(loadedRows.map(customer => customer.id));

  useEffect(() => {
    if (!q.data) return;
    setLoadedRows(current => {
      if (!cursor) return q.data.rows;
      const existingIds = new Set(current.map(customer => customer.id));
      return [...current, ...q.data.rows.filter(customer => !existingIds.has(customer.id))];
    });
    setHasMore(q.data.has_more);
  }, [q.data, cursor]);

  const counts = countsQuery.data;
  const loadMore = () => {
    const last = loadedRows[loadedRows.length - 1];
    if (!last || !hasMore || q.isFetching) return;
    setCursor({ created_at: last.created_at, id: last.id });
  };

  return (
    <div>
      <PageHeader title="العملاء" subtitle={counts ? `${counts.active} عميل نشط` : "العملاء النشطون"} action={<Button className="nl-new-customer-button h-11 rounded-full px-5 text-white" onClick={() => setAdd(true)} aria-label="عميل جديد"><span>عميل جديد</span><Plus className="size-5" /></Button>} />
      <div className="space-y-3">
        <Segmented value={tab} onChange={setTab} options={[
          { value: "active", label: "النشطون", count: counts?.active },
          { value: "d1", label: "تجديد 1", count: counts?.renewal_1 },
          { value: "d15", label: `تجديد ${secondDay}`, count: counts?.renewal_15 },
          { value: "vip", label: "VIP", count: counts?.vip },
        ]} />
        <div className="nl-customer-search"><SearchBox value={search} onChange={setSearch} placeholder="ابحث بالاسم أو رقم التفعيل أو العيلة أو واتساب..." /></div>
        {loadedRows.length === 0 && q.isLoading ? <SectionLoadingSkeleton rows={4} /> : loadedRows.length === 0 && q.error ? <ErrorBox error={q.error} onRetry={() => q.refetch()} /> : loadedRows.length === 0 ? (
          <EmptyState title={search ? "لا توجد نتائج" : "لا يوجد عملاء هنا بعد"} hint={search ? "جرّب رقمًا أو اسمًا آخر" : "ابدأ بإضافة أول عميل أو استورد بياناتك القديمة من الإعدادات."} action={!search && <Button className="nl-new-customer-button rounded-full px-5 text-white" onClick={() => setAdd(true)}><span>عميل جديد</span><Plus className="size-4" /></Button>} />
        ) : (
          <>
            {paymentError ? <p className="text-xs text-destructive">تعذر تحميل حالة السداد لهذه القائمة.</p> : null}
            <div className="grid gap-3 md:grid-cols-2">{loadedRows.map(customer => <CustomerCard key={customer.id} c={customer} payment={pay(customer.id)} glass />)}</div>
            {hasMore || q.error ? (
              <div className="flex flex-col items-center gap-2 py-2">
                <Button variant="outline" disabled={q.isFetching} onClick={q.error ? () => q.refetch() : loadMore}>
                  {q.isFetching ? <><Loader2 className="size-4 animate-spin" /> جاري تحميل المزيد...</> : q.error ? "إعادة المحاولة" : "تحميل المزيد"}
                </Button>
                {q.error && <span className="text-xs text-destructive">تعذر تحميل بقية العملاء. يمكنك إعادة المحاولة.</span>}
              </div>
            ) : <p className="py-2 text-center text-xs text-muted-foreground">وصلت إلى نهاية القائمة</p>}
          </>
        )}
      </div>
      <CustomerDialog open={add} onOpenChange={setAdd} showStatusSelector={false} />
    </div>
  );
}
