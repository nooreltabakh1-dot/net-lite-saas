import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FilePlus2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, EmptyState, ErrorBox, Loading, Num, PageHeader, Pill, SearchBox, Segmented, VipCrown } from "@/components/app/common";
import { ConfirmDialog } from "@/components/app/confirm";
import { useRun } from "@/components/app/use-run";
import { ScrollSentinel } from "@/components/app/show-more";
import { renewalLinesPageQuery, type RenewalLinesCursor, type RenewalLinePageRow } from "@/lib/data";
import { generateInvoices } from "@/lib/actions";
import { cairoDeadline, paymentDeadlineDate, deadlineLabel, isOverdue, currentCycle, cycleForMonth, cycleLabel, invoiceDayFor, invoiceIssueDate, money, nextCycle, packageLabel, todayCairo, type CycleDay } from "@/lib/rules";
import { useRenewalDays } from "@/lib/tenant-context";
import { useClock } from "@/components/app/use-clock";


export const Route = createFileRoute("/_authenticated/renewals")({
  head: () => ({ meta: [{ title: "التجديدات | Net Lite" }, { name: "description", content: "التجديدات وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "التجديدات | Net Lite" }, { property: "og:description", content: "التجديدات وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: Renewals,
});

function Renewals() {
  const queryClient = useQueryClient();
  const today = todayCairo();
  const now = useClock();
  const { days, secondDay } = useRenewalDays();
  const cur = currentCycle(today, days);
  const nxt = nextCycle(today, days);
  const [month, setMonth] = useState(cur.date.slice(0, 7));
  const [day, setDay] = useState<CycleDay>(cur.day);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "none" | "pending" | "paid">("all");
  const [confirmGen, setConfirmGen] = useState(false);
  const [cursor, setCursor] = useState<RenewalLinesCursor | null>(null);
  const [loadedRows, setLoadedRows] = useState<RenewalLinePageRow[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const period = cycleForMonth(month, day);
  const { run, busy } = useRun();

  useEffect(() => {
    const handle = window.setTimeout(() => setDebouncedSearch(search), 250);
    return () => window.clearTimeout(handle);
  }, [search]);

  useEffect(() => {
    setCursor(null);
    setLoadedRows([]);
    setHasMore(false);
  }, [period, filter, debouncedSearch]);

  const q = useQuery(renewalLinesPageQuery({
    day,
    period,
    search: debouncedSearch,
    invoiceFilter: filter,
    cursor,
    pageSize: 40,
  }));

  useEffect(() => {
    if (!q.data) return;
    setLoadedRows(current => {
      if (!cursor) return q.data.rows;
      const existingIds = new Set(current.map(row => row.subscription_id));
      return [...current, ...q.data.rows.filter(row => !existingIds.has(row.subscription_id))];
    });
    setHasMore(q.data.has_more);
  }, [q.data, cursor]);

  const loadMore = () => {
    const last = loadedRows[loadedRows.length - 1];
    if (!last || !hasMore || q.isFetching) return;
    setCursor({
      customer_created_at: last.customer_created_at,
      customer_id: last.customer_id,
      subscription_created_at: last.subscription_created_at,
      subscription_id: last.subscription_id,
    });
  };

  const totals = q.data?.totals;
  const filteredCount = q.data?.filtered_count ?? 0;
  const isToday = period === today;
  const issue = invoiceIssueDate(period);

  return (
    <div>
      <PageHeader title="التجديدات ومواعيد الاستحقاق" subtitle={`التجديد يوم 1 ويوم ${secondDay} · الفاتورة تنزل يوم 28 (لتجديد 1) ويوم ${invoiceDayFor(secondDay)} (لتجديد ${secondDay})`} />

      <Card className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={period === cur.date ? "default" : "outline"} onClick={() => { setMonth(cur.date.slice(0, 7)); setDay(cur.day); }}>
            الدورة الحالية ({cycleLabel(cur.date)})
          </Button>
          <Button size="sm" variant={period === nxt.date ? "default" : "outline"} onClick={() => { setMonth(nxt.date.slice(0, 7)); setDay(nxt.day); }}>
            القادمة ({cycleLabel(nxt.date)})
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          <Segmented<string>
            value={String(day)}
            onChange={(v) => setDay(Number(v) === secondDay ? secondDay : 1)}
            options={[
              { value: "1", label: "يوم 1" },
              { value: String(secondDay), label: `يوم ${secondDay}` },
            ]}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm">
            <p>
              تجديد <span className="font-bold">{cycleLabel(period)}</span>
              {isToday && <Pill tone="info" className="ms-2">التجديد اليوم</Pill>}
            </p>
            <p className="text-muted-foreground">
              الفاتورة تنزل <span className="font-semibold text-foreground">{cycleLabel(issue)}</span>
              {issue === today && <Pill tone="warning" className="ms-2">تنزل اليوم</Pill>}
            </p>
            <p className="mt-1 font-semibold">آخر موعد للسداد: {deadlineLabel({ status: "pending", due_date: issue, payment_deadline_at: cairoDeadline(paymentDeadlineDate(issue, day)) })}</p>
          </div>
          <Button onClick={() => setConfirmGen(true)} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <FilePlus2 />} إصدار فواتير الدورة
          </Button>
        </div>
      </Card>

      <div className="my-3 grid grid-cols-2 gap-2 md:grid-cols-4">
        <Card className="p-3"><p className="text-xs text-muted-foreground">خطوط مستحقة</p><Num className="text-2xl font-bold">{totals?.lines ?? 0}</Num></Card>
        <Card className="p-3"><p className="text-xs text-muted-foreground">المتوقع</p><p className="text-lg font-bold">{money(totals?.expected ?? 0)}</p></Card>
        <Card className="p-3"><p className="text-xs text-muted-foreground">فواتير صادرة</p><Num className="text-2xl font-bold">{totals?.issued ?? 0}</Num></Card>
        <Card className="p-3"><p className="text-xs text-muted-foreground">مدفوعة</p><Num className="text-2xl font-bold text-success">{totals?.paid ?? 0}</Num></Card>
      </div>

      <div className="space-y-3">
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "الكل" },
            { value: "none", label: "بدون فاتورة" },
            { value: "pending", label: "غير مدفوعة" },
            { value: "paid", label: "مدفوعة" },
          ]}
        />
        <SearchBox value={search} onChange={setSearch} />
        {q.isLoading && loadedRows.length === 0 ? (
          <Loading />
        ) : q.error ? (
          <ErrorBox error={q.error} onRetry={() => q.refetch()} />
        ) : filteredCount === 0 ? (
          <EmptyState title="لا توجد تجديدات في هذه الدورة" />
        ) : (
          <>
            <div className="grid gap-2 md:grid-cols-2">
              {loadedRows.map((row) => (
                <Link key={row.subscription_id} to="/customers/$id" params={{ id: row.customer_id }}>
                  <Card className="flex items-center justify-between gap-3 p-3 hover:border-foreground/20">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 truncate font-semibold">
                        {row.is_vip && <VipCrown />}
                        {row.customer_name}
                        {row.label && <span className="text-sm font-normal text-muted-foreground">· {row.label}</span>}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {packageLabel({ package_name: row.package_name, package_type: row.package_type, size_gb: row.size_gb })} · {money(row.price)}
                        {row.customer_status === "reserved" && " · محجوز"}
                      </p>
                    </div>
                    {row.invoice_id !== null ? (
                      row.invoice_status === "paid" ? <Pill tone="success">مدفوع</Pill> :
                        isOverdue({ status: row.invoice_status ?? "pending", due_date: row.invoice_due_date ?? "", payment_deadline_at: row.invoice_payment_deadline_at }, now) ? <Pill tone="destructive">متأخر</Pill> : <Pill tone="warning">مهلة السداد</Pill>
                    ) : (
                      <Pill>لم تصدر</Pill>
                    )}
                  </Card>
                </Link>
              ))}
            </div>
            {hasMore && <ScrollSentinel onLoadMore={loadMore} rearmKey={loadedRows.length} disabled={q.isFetching} />}
          </>
        )}
      </div>

      <ConfirmDialog
        open={confirmGen}
        onOpenChange={setConfirmGen}
        title={`إصدار فواتير تجديد ${cycleLabel(period)}؟`}
        description={`ستصدر فاتورة بقيمة الباقة لكل خط نشط تجديده في هذه الدورة (بما فيهم المحجوزين)، بتاريخ نزول ${cycleLabel(issue)} وآخر موعد للسداد ${paymentDeadlineDate(issue, day)} الساعة 4:00 عصرًا بتوقيت القاهرة. لن تتكرر أي فاتورة.`}
        confirmLabel="إصدار"
        onConfirm={async () => {
          const n = await run(() => generateInvoices(period), undefined, ["invoices", "stats", "renewals"]);
          if (n !== undefined) {
            toast.success(n > 0 ? `تم إصدار ${n} فاتورة` : "كل فواتير هذه الدورة صادرة بالفعل");
            setCursor(null);
            setLoadedRows([]);
            await queryClient.invalidateQueries({ queryKey: ["renewals", "lines-page"] });
          }
        }}
      />
    </div>
  );
}
