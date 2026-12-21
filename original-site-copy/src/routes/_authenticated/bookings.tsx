import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Plus, Send, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorBox, Num, PageHeader, SectionLoadingSkeleton, SearchBox, Segmented, copyText } from "@/components/app/common";
import { CustomerCard, lineSummary } from "@/components/app/customer-card";
import { ScrollSentinel } from "@/components/app/show-more";
import { appendUniqueBookingRows, bookingCustomersPageQuery, packagesQuery, familyLineDirectoryQuery, type BookingCustomerListItem } from "@/lib/data";
import { useRenewalDays } from "@/lib/tenant-context";
import { useWhatsApp } from "@/components/app/use-whatsapp";
import { bookingMessage } from "@/lib/messages";
import { whatsappLink } from "@/lib/rules";
import { CustomerDialog } from "@/components/app/customer-dialog";
import { ActivateDialog } from "@/components/app/activate-dialog";

export const Route = createFileRoute("/_authenticated/bookings")({
  head: () => ({ meta: [{ title: "الحجوزات والتفعيل | Net Lite" }, { name: "description", content: "الحجوزات والتفعيل وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "الحجوزات والتفعيل | Net Lite" }, { property: "og:description", content: "الحجوزات والتفعيل وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: Bookings,
});

function Bookings() {
  const queryClient = useQueryClient();
  useEffect(() => {
    void Promise.all([queryClient.prefetchQuery(packagesQuery()), queryClient.prefetchQuery(familyLineDirectoryQuery())]);
  }, [queryClient]);
  const wa = useWhatsApp();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [tab, setTab] = useState<"d1" | "d15">("d1");
  const [add, setAdd] = useState(false);
  const [act, setAct] = useState<BookingCustomerListItem | null>(null);
  const [cursor, setCursor] = useState<{ created_at: string; customer_id: string } | null>(null);
  const [loadedRows, setLoadedRows] = useState<BookingCustomerListItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  useEffect(() => { const handle = window.setTimeout(() => setDebouncedSearch(search), 250); return () => window.clearTimeout(handle); }, [search]);
  useEffect(() => { setCursor(null); setLoadedRows([]); setHasMore(false); }, [tab, debouncedSearch]);
  const { days, secondDay } = useRenewalDays();
  const q = useQuery(bookingCustomersPageQuery({ day: tab === "d1" ? 1 : secondDay, search: debouncedSearch, cursor, pageSize: 40, renewalDays: days }));
  useEffect(() => {
    if (!q.data) return;
    setLoadedRows(current => {
      if (!cursor) return q.data.rows;
      return appendUniqueBookingRows(current, q.data.rows);
    });
    setHasMore(q.data.has_more);
  }, [q.data, cursor]);
  const loadMore = () => {
    const last = loadedRows[loadedRows.length - 1];
    if (!last || !hasMore || q.isFetching) return;
    setCursor({ created_at: last.created_at, customer_id: last.id });
  };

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
        عدد العملاء الحاجزين: <Num className="font-semibold">{q.data?.reserved_count ?? 0}</Num>
      </p>
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: "d1", label: "حجز تفعيل يوم 1", count: q.data?.day1_count ?? 0 },
          { value: "d15", label: `حجز تفعيل يوم ${secondDay}`, count: q.data?.day15_count ?? 0 },
        ]}
      />
      <div className="mt-3">
        {q.isLoading ? (
          <SectionLoadingSkeleton rows={4} />
        ) : q.error ? (
          <ErrorBox error={q.error} onRetry={() => q.refetch()} />
        ) : loadedRows.length === 0 ? (
          <EmptyState title={tab === "d1" ? "لا توجد حجوزات تفعيل يوم 1" : `لا توجد حجوزات تفعيل يوم ${secondDay}`} hint="سجّل حجزًا جديدًا أو اختر قسمًا آخر." />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {loadedRows.map((c) => (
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
        {hasMore && <ScrollSentinel onLoadMore={loadMore} rearmKey={loadedRows.length} disabled={q.isFetching} />}
      </div>
      <CustomerDialog open={add} onOpenChange={setAdd} defaultStatus="reserved" showStatusSelector={false} fastOpen />
      <ActivateDialog open={!!act} onOpenChange={(v) => !v && setAct(null)} customer={act} />
    </div>
  );
}
