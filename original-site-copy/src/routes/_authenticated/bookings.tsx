import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Copy, Plus, Send, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorBox, Num, PageHeader, SectionLoadingSkeleton, SearchBox, Segmented, copyText } from "@/components/app/common";
import { CustomerCard, lineSummary } from "@/components/app/customer-card";
import { bookingCustomersQuery, fetchMerchantCustomerCounts, fetchMerchantCustomerPage, MERCHANT_LIST_PAGE_SIZE, type BookingCustomerListItem } from "@/lib/data";
import { useWhatsApp } from "@/components/app/use-whatsapp";
import { customerMatches } from "@/lib/search";
import { bookingMessage } from "@/lib/messages";
import { whatsappLink } from "@/lib/rules";
import { CustomerDialog } from "@/components/app/customer-dialog";
import { ActivateDialog } from "@/components/app/activate-dialog";

export const Route = createFileRoute("/_authenticated/bookings")({
  head: () => ({ meta: [{ title: "الحجوزات والتفعيل | Net Lite" }, { name: "description", content: "الحجوزات والتفعيل وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "الحجوزات والتفعيل | Net Lite" }, { property: "og:description", content: "الحجوزات والتفعيل وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: Bookings,
});

function Bookings() {
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<"d1" | "d15">("d1");
  const [add, setAdd] = useState(false);
  const [act, setAct] = useState<BookingCustomerListItem | null>(null);
  const q = useInfiniteQuery({
    queryKey: ["customers", "booking-pages", tab],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => fetchMerchantCustomerPage<BookingCustomerListItem>("reserved", pageParam, tab === "d1" ? 1 : 15),
    getNextPageParam: (lastPage, allPages) => allPages.reduce((count, page) => count + page.rows.length, 0) < lastPage.total_count ? allPages.length : undefined,
    enabled: search.trim().length === 0,
    staleTime: 5 * 60_000,
  });
  const searchQuery = useQuery({ ...bookingCustomersQuery(), enabled: search.trim().length > 0 });
  const countsQuery = useQuery({ queryKey: ["customers", "booking-page-counts"], queryFn: () => fetchMerchantCustomerCounts("reserved"), staleTime: 5 * 60_000 });
  const wa = useWhatsApp();
  const reserved = useMemo(() => search.trim() ? searchQuery.data ?? [] : q.data?.pages.flatMap((page) => page.rows) ?? [], [q.data, search, searchQuery.data]);
  const list = useMemo(() => reserved.filter((c) =>
    customerMatches(c, search)
    && c.subscriptions.some((line) => line.status === "active" && line.renewal_day === (tab === "d1" ? 1 : 15))
  ), [reserved, search, tab]);
  const total = search.trim() ? searchQuery.data?.length ?? 0 : countsQuery.data?.total ?? 0;

  const msgFor = (c: BookingCustomerListItem) => bookingMessage(c, c.subscriptions.filter((s) => s.status === "active"), wa.settings);

  return (
    <div>
      <PageHeader
        title="الحجوزات والتفعيل"
        subtitle="العملاء المحجوزون. عند التفعيل ينتقلون لقسم العملاء النشطين."
        action={
          <Button className="nl-new-customer-button h-11 rounded-full px-5 text-white" onClick={() => setAdd(true)} aria-label="حجز جديد">
            <span>حجز جديد</span>
            <Plus className="size-5" />
          </Button>
        }
      />
      <div className="mb-2">
        <SearchBox value={search} onChange={setSearch} />
      </div>
      <p className="mb-3 text-xs text-muted-foreground">
        عدد العملاء الحاجزين: <Num className="font-semibold">{total}</Num>
      </p>
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: "d1", label: "حجز تفعيل يوم 1", count: countsQuery.data?.day_1 ?? 0 },
          { value: "d15", label: "حجز تفعيل يوم 15", count: countsQuery.data?.day_15 ?? 0 },
        ]}
      />
      <div className="mt-3">
        {(search.trim() ? searchQuery.isLoading : q.isLoading) ? (
          <SectionLoadingSkeleton rows={4} />
        ) : (search.trim() ? searchQuery.error : q.error) ? (
          <ErrorBox error={(search.trim() ? searchQuery.error : q.error)!} onRetry={() => { if (search.trim()) void searchQuery.refetch(); else void q.refetch(); }} />
        ) : list.length === 0 ? (
          <EmptyState title={tab === "d1" ? "لا توجد حجوزات تفعيل يوم 1" : "لا توجد حجوزات تفعيل يوم 15"} hint="سجّل حجزًا جديدًا أو اختر قسمًا آخر." />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {list.map((c) => (
              <CustomerCard
                key={c.id}
                c={c}
                footer={
                  <div className="space-y-2">
                    <p className="text-xs text-muted-foreground">
                      {lineSummary(c).text}
                      {c.subscriptions[0]?.family_number && <> · عيلة: <Num>{c.subscriptions[0].family_number}</Num></>}
                    </p>
                    <div className="grid grid-cols-[1fr_auto] gap-2">
                      <Button
                        variant="whatsapp"
                        disabled={wa.sending}
                        onClick={() => {
                          const phone = c.whatsapp_number;
                          if (!whatsappLink(phone)) return void toast.error("لا يوجد رقم واتساب صحيح");
                          void wa.sendMessage({ phone, text: msgFor(c), kind: "booking", customerId: c.id });
                        }}
                      >
                        <Send /> رسالة الحجز
                      </Button>
                      <Button variant="outline" onClick={() => copyText(msgFor(c), "تم نسخ الرسالة")} aria-label="نسخ النص">
                        <Copy />
                      </Button>
                    </div>
                    <Button className="w-full" onClick={() => setAct(c)}>
                      <UserCheck /> تنشيط
                    </Button>
                  </div>
                }
              />
            ))}
          </div>
        )}
        {!search.trim() && q.hasNextPage && <div className="flex justify-center pt-2"><Button variant="outline" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{q.isFetchingNextPage ? "جارٍ تحميل المزيد..." : "المزيد"}</Button></div>}
      </div>
      <CustomerDialog open={add} onOpenChange={setAdd} defaultStatus="reserved" showStatusSelector={false} fastOpen />
      <ActivateDialog open={!!act} onOpenChange={(v) => !v && setAct(null)} customer={act} />
    </div>
  );
}
