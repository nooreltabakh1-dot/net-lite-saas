import { useState, useMemo } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorBox, PageHeader, SectionLoadingSkeleton, SearchBox, Segmented } from "@/components/app/common";
import { CustomerCard } from "@/components/app/customer-card";
import { CustomerDialog } from "@/components/app/customer-dialog";
import { usePaymentMap } from "@/components/app/use-payment-map";
import { activeCustomerListQuery, fetchMerchantCustomerCounts, fetchMerchantCustomerPage, MERCHANT_LIST_PAGE_SIZE } from "@/lib/data";
import { customerMatches } from "@/lib/search";

export const Route = createFileRoute("/_authenticated/customers/")({
  head: () => ({ meta: [{ title: "العملاء | Net Lite" }, { name: "description", content: "العملاء وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "العملاء | Net Lite" }, { property: "og:description", content: "العملاء وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: CustomersPage,
});

type Tab = "active" | "d1" | "d15" | "vip";

function CustomersPage() {
  const [tab, setTab] = useState<Tab>("active");
  const [search, setSearch] = useState("");
  const [add, setAdd] = useState(false);
  const q = useInfiniteQuery({
    queryKey: ["customers", "active-pages", tab],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => fetchMerchantCustomerPage<import("@/lib/data").ActiveCustomerListItem>(
      "active", pageParam, tab === "d1" ? 1 : tab === "d15" ? 15 : null, tab === "vip" ? true : null,
    ),
    getNextPageParam: (lastPage, allPages) => allPages.reduce((count, page) => count + page.rows.length, 0) < lastPage.total_count ? allPages.length : undefined,
    enabled: search.trim().length === 0,
    staleTime: 5 * 60_000,
  });
  const searchQuery = useQuery({ ...activeCustomerListQuery(), enabled: search.trim().length > 0 });
  const countsQuery = useQuery({ queryKey: ["customers", "active-page-counts"], queryFn: () => fetchMerchantCustomerCounts("active"), staleTime: 5 * 60_000 });
  const active = useMemo(() => search.trim() ? (searchQuery.data ?? []).filter((c) => c.status === "active") : q.data?.pages.flatMap((page) => page.rows) ?? [], [q.data, search, searchQuery.data]);
  const list = useMemo(() => active.filter((c) => {
    if (!customerMatches(c, search)) return false;
    if (tab === "d1" && !c.subscriptions.some((line) => line.status === "active" && line.renewal_day === 1)) return false;
    if (tab === "d15" && !c.subscriptions.some((line) => line.status === "active" && line.renewal_day === 15)) return false;
    if (tab === "vip" && !c.is_vip) return false;
    return true;
  }), [active, search, tab]);
  const total = countsQuery.data?.total ?? 0;
  const counts = countsQuery.data;
  const customerIds = useMemo(() => active.map((customer) => customer.id), [active]);
  const pay = usePaymentMap(customerIds.length > 0, customerIds);

  return (
    <div>
      <PageHeader
        title="العملاء"
        subtitle={`${total} عميل نشط`}
        action={
          <Button
            className="nl-new-customer-button h-11 rounded-full px-5 text-white"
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
            { value: "d1", label: "تجديد 1", count: counts?.day_1 ?? 0 },
            { value: "d15", label: "تجديد 15", count: counts?.day_15 ?? 0 },
            { value: "vip", label: "VIP", count: counts?.vip ?? 0 },
          ]}
        />
        <div className="nl-customer-search">
          <SearchBox value={search} onChange={setSearch} placeholder="ابحث بالاسم أو رقم التفعيل أو العيلة أو واتساب..." />
        </div>
        {(search.trim() ? searchQuery.isLoading : q.isLoading) ? (
          <SectionLoadingSkeleton rows={4} />
        ) : (search.trim() ? searchQuery.error : q.error) ? (
          <ErrorBox error={(search.trim() ? searchQuery.error : q.error)!} onRetry={() => { if (search.trim()) void searchQuery.refetch(); else void q.refetch(); }} />
        ) : list.length === 0 ? (
          <EmptyState
            title={search ? "لا توجد نتائج" : "لا يوجد عملاء هنا بعد"}
            hint={search ? "جرّب رقمًا أو اسمًا آخر" : "ابدأ بإضافة أول عميل أو استورد بياناتك القديمة من الإعدادات."}
            action={!search && <Button className="nl-new-customer-button rounded-full px-5 text-white" onClick={() => setAdd(true)}><span>عميل جديد</span><Plus className="size-4" /></Button>}
          />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {list.map((c) => (
              <CustomerCard key={c.id} c={c} payment={pay(c.id)} glass />
            ))}
          </div>
        )}
        {!search.trim() && q.hasNextPage && <div className="flex justify-center pt-2"><Button variant="outline" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{q.isFetchingNextPage ? "جارٍ تحميل المزيد..." : "المزيد"}</Button></div>}
      </div>
      <CustomerDialog open={add} onOpenChange={setAdd} showStatusSelector={false} />
    </div>
  );
}
