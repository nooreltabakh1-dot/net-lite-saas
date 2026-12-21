import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Bell, Send, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, ErrorBox, Loading, Num, PageHeader, Pill, SearchBox, Segmented, VipCrown } from "@/components/app/common";
import { PaymentRequestButtons } from "@/components/app/whatsapp";
const PayDialog = lazy(() => import("@/components/app/invoice-dialogs").then((module) => ({ default: module.PayDialog })));
import { ScrollSentinel } from "@/components/app/show-more";
import { useWhatsApp } from "@/components/app/use-whatsapp";
import { ConfirmDialog } from "@/components/app/confirm";
import { paymentMessage } from "@/lib/messages";
import { appendUniqueDebtGroups, debtsPageQuery, fetchDebtsPage, type DebtsPageGroup, type InvoiceWithRefs } from "@/lib/data";
import { deadlineLabel, formatDateTime, isOverdue, money, packageLabel, whatsappLink } from "@/lib/rules";
import { useClock } from "@/components/app/use-clock";


export const Route = createFileRoute("/_authenticated/debts")({
  head: () => ({ meta: [{ title: "غير المسددين والمديونيات | Net Lite" }, { name: "description", content: "غير المسددين والمديونيات وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "غير المسددين والمديونيات | Net Lite" }, { property: "og:description", content: "غير المسددين والمديونيات وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: Debts,
});

type Group = DebtsPageGroup & { overdue: boolean };

function Debts() {
  const now = useClock();
  const [tab, setTab] = useState<"all" | "overdue" | "not_sent" | "sent">("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [cursor, setCursor] = useState<{ overdue: boolean; total: number; customer_id: string } | null>(null);
  const [loadedRows, setLoadedRows] = useState<DebtsPageGroup[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [pay, setPay] = useState<InvoiceWithRefs | null>(null);
  const wa = useWhatsApp();
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulk, setBulk] = useState<{ done: number; total: number; failed: number } | null>(null);

  useEffect(() => {
    const handle = window.setTimeout(() => setDebouncedSearch(search), 250);
    return () => window.clearTimeout(handle);
  }, [search]);
  useEffect(() => {
    setCursor(null);
    setLoadedRows([]);
    setHasMore(false);
  }, [tab, debouncedSearch]);

  const q = useQuery(debtsPageQuery({ tab, search: debouncedSearch, cursor, pageSize: 40 }));
  useEffect(() => {
    if (!q.data) return;
    setLoadedRows((current) => cursor ? appendUniqueDebtGroups(current, q.data.rows) : q.data.rows);
    setHasMore(q.data.has_more);
  }, [q.data, cursor]);

  const loadMore = () => {
    const last = loadedRows[loadedRows.length - 1];
    if (!last || !hasMore || q.isFetching) return;
    setCursor({ overdue: last.overdue, total: Number(last.total), customer_id: last.customer_id });
  };

  // The database provides the page ordering; recalculate only the live deadline flag
  // from each returned invoice so cards still flip to overdue while this screen stays open.
  const groups = useMemo(() => loadedRows
    .map((group) => ({ ...group, overdue: group.invoices.some((invoice) => isOverdue(invoice, now)) }))
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || Number(b.total) - Number(a.total) || a.customer_id.localeCompare(b.customer_id)),
    [loadedRows, now]);
  const notSentCount = q.data?.counts.not_sent ?? 0;

  async function sendBulk() {
    const targets: DebtsPageGroup[] = [];
    let nextCursor: { overdue: boolean; total: number; customer_id: string } | null = null;
    let morePages = true;
    while (morePages) {
      const page = await fetchDebtsPage({ tab: "not_sent", pageSize: 100, search: "", cursor: nextCursor });
      targets.push(...page.rows.filter((group) => whatsappLink(group.phone)));
      morePages = page.has_more;
      const last = page.rows[page.rows.length - 1];
      nextCursor = last ? { overdue: last.overdue, total: Number(last.total), customer_id: last.customer_id } : null;
      if (morePages && !last) break;
    }
    let failed = 0;
    setBulk({ done: 0, total: targets.length, failed: 0 });
    for (let i = 0; i < targets.length; i++) {
      const g = targets[i];
      if (!g) continue;
      const err = await wa.sendSilently({
        phone: g.phone,
        text: paymentMessage(wa.settings, g.name, g.invoices),
        kind: "payment_request",
        customerId: g.customer_id,
        invoiceIds: g.invoices.map((x) => x.id),
      });
      if (err) {
        failed++;
        if (i === 0 && /تعذر إكمال طلب واتساب|خدمة واتساب/.test(err)) {
          toast.error(err);
          break;
        }
      }
      setBulk({ done: i + 1, total: targets.length, failed });
      if (i < targets.length - 1) await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    await q.refetch();
    setBulk(null);
    if (failed) toast.warning(`تم الإرسال لـ ${targets.length - failed} عميل، وتعذر ${failed}`);
    else toast.success(`تم إرسال طلب الدفع لـ ${targets.length} عميل ✅`);
  }

  const counts = q.data?.counts;
  return (
    <div>
      <PageHeader title="غير المسددين والمديونيات" subtitle={`${counts?.all ?? 0} عميل · إجمالي ${money(q.data?.total_debt ?? 0)}`} />
      <div className="space-y-3">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "all", label: "الكل", count: counts?.all ?? 0 },
            { value: "overdue", label: "متأخرون", count: counts?.overdue ?? 0 },
            { value: "not_sent", label: "لم يُرسل طلب", count: counts?.not_sent ?? 0 },
            { value: "sent", label: "تم الإرسال", count: counts?.sent ?? 0 },
          ]}
        />
        {wa.direct && notSentCount > 0 && (
          <Button variant="whatsapp" className="w-full" disabled={!!bulk} onClick={() => setBulkOpen(true)}>
            {bulk ? (
              <>
                <Loader2 className="animate-spin" /> جارٍ الإرسال {bulk.done} / {bulk.total}
              </>
            ) : (
              <>
                <Send /> إرسال طلب دفع لكل من لم يُرسل له ({notSentCount})
              </>
            )}
          </Button>
        )}
        <SearchBox value={search} onChange={setSearch} />
        {q.isLoading ? (
          <Loading />
        ) : q.error ? (
          <ErrorBox error={q.error} onRetry={() => q.refetch()} />
        ) : groups.length === 0 ? (
          <EmptyState title="لا توجد مديونيات هنا 👌" />
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            {groups.map((g) => (
              <Card key={g.customer_id}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link to="/customers/$id" params={{ id: g.customer_id }} className="flex items-center gap-1.5 text-lg font-bold hover:underline">
                      {g.is_vip && <VipCrown />}
                      {g.name}
                    </Link>
                    <Num className="text-sm text-muted-foreground">{g.phone || "—"}</Num>
                  </div>
                  <div className="text-end">
                    <p className="text-lg font-bold">{money(g.total)}</p>
                    {g.overdue ? <Pill tone="destructive">متأخر</Pill> : <Pill tone="warning">في مهلة السداد</Pill>}
                  </div>
                </div>
                <div className="my-3 space-y-1.5">
                  {g.invoices.map((i) => (
                    <div key={i.id} className="nl-liquid-card flex items-center justify-between gap-2 rounded-xl bg-muted/60 px-3 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="truncate">
                          {i.subscription ? `${i.subscription.label ? i.subscription.label + " · " : ""}${packageLabel(i.subscription)}` : i.invoice_number}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          آخر موعد للسداد {deadlineLabel(i)} · {money(i.amount)}
                          {isOverdue(i, now) && <span className="text-destructive"> · متأخر</span>}
                        </p>
                      </div>
                      <Button size="sm" variant="whatsapp-outline" onClick={() => setPay(i)}>
                        <CheckCircle2 /> دفع
                      </Button>
                    </div>
                  ))}
                </div>
                {g.last_sent && (
                  <p className="mb-2 flex items-center gap-1 text-xs text-muted-foreground">
                    <Bell className="size-3.5" /> آخر طلب سداد: <Num>{formatDateTime(g.last_sent)}</Num>
                  </p>
                )}
                {g.overdue && <p className="mb-3 text-sm font-semibold text-destructive">انتهت المهلة — مستحق للإزالة من الباقة، بانتظار تأكيد المسؤول؛ لم تتم إزالة الخط.</p>}
                <PaymentRequestButtons name={g.name} phone={g.phone} invoices={g.invoices} customerId={g.customer_id} />
              </Card>
            ))}
          </div>
        )}
        {hasMore && <ScrollSentinel onLoadMore={loadMore} rearmKey={loadedRows.length} disabled={q.isFetching} />}
      </div>
      {pay && (
        <Suspense fallback={null}>
          <PayDialog open={!!pay} onOpenChange={(v) => !v && setPay(null)} invoice={pay} />
        </Suspense>
      )}
      <ConfirmDialog
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        title={`إرسال طلب دفع لـ ${notSentCount} عميل؟`}
        description="ستُرسل الرسائل تلقائيًا من رقم واتساب النشاط من خلال نت لايت، رسالة كل بضع ثوانٍ. اترك الصفحة مفتوحة حتى ينتهي الإرسال."
        confirmLabel="إرسال"
        onConfirm={() => void sendBulk()}
      />
    </div>
  );
}
