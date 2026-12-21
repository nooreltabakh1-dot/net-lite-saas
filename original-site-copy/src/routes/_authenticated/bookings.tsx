import { useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Plus, Send, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorBox, Num, PageHeader, SectionLoadingSkeleton, SearchBox, Segmented, copyText } from "@/components/app/common";
import { CustomerCard, lineSummary } from "@/components/app/customer-card";
import { useShowMore } from "@/components/app/show-more";
import { bookingCustomersQuery, packagesQuery, familyLineDirectoryQuery, type BookingCustomerListItem } from "@/lib/data";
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
  const queryClient = useQueryClient();
  useEffect(() => {
    void Promise.all([queryClient.prefetchQuery(packagesQuery()), queryClient.prefetchQuery(familyLineDirectoryQuery())]);
  }, [queryClient]);
  const q = useQuery(bookingCustomersQuery());
  const wa = useWhatsApp();
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<"d1" | "d15">("d1");
  const [add, setAdd] = useState(false);
  const [act, setAct] = useState<BookingCustomerListItem | null>(null);
  const reserved = useMemo(() => (q.data ?? []).filter((c) => c.status === "reserved"), [q.data]);
  const countFor = (day: 1 | 15) => reserved.filter((c) => c.subscriptions.some((s) => s.status === "active" && s.renewal_day === day)).length;
  const list = useMemo(() => reserved.filter((c) => {
    const matchesDay = c.subscriptions.some((s) => s.status === "active" && s.renewal_day === (tab === "d1" ? 1 : 15));
    return matchesDay && customerMatches(c, search);
  }), [reserved, search, tab]);
  const { visible, more } = useShowMore(list, `${tab}|${search}`);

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
        عدد العملاء الحاجزين: <Num className="font-semibold">{reserved.length}</Num>
      </p>
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: "d1", label: "حجز تفعيل يوم 1", count: countFor(1) },
          { value: "d15", label: "حجز تفعيل يوم 15", count: countFor(15) },
        ]}
      />
      <div className="mt-3">
        {q.isLoading ? (
          <SectionLoadingSkeleton rows={4} />
        ) : q.error ? (
          <ErrorBox error={q.error} onRetry={() => q.refetch()} />
        ) : list.length === 0 ? (
          <EmptyState title={tab === "d1" ? "لا توجد حجوزات تفعيل يوم 1" : "لا توجد حجوزات تفعيل يوم 15"} hint="سجّل حجزًا جديدًا أو اختر قسمًا آخر." />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {visible.map((c) => (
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
        {more}
      </div>
      <CustomerDialog open={add} onOpenChange={setAdd} defaultStatus="reserved" showStatusSelector={false} fastOpen />
      <ActivateDialog open={!!act} onOpenChange={(v) => !v && setAct(null)} customer={act} />
    </div>
  );
}
