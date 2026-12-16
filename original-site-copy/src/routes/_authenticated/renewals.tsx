import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { FilePlus2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, EmptyState, ErrorBox, Loading, Num, PageHeader, Pill, SearchBox, Segmented, VipCrown } from "@/components/app/common";
import { ConfirmDialog } from "@/components/app/confirm";
import { useRun } from "@/components/app/use-run";
import { useShowMore } from "@/components/app/show-more";
import { supabase } from "@/integrations/supabase/client";
import { renewalCustomersQuery, arabicError } from "@/lib/data";
import { generateInvoices } from "@/lib/actions";
import { cairoDeadline, paymentDeadlineDate, deadlineLabel, isOverdue, currentCycle, cycleForMonth, cycleLabel, invoiceIssueDate, money, nextCycle, packageLabel, todayCairo, type CycleDay } from "@/lib/rules";
import { useClock } from "@/components/app/use-clock";
import { normalizeQuery } from "@/lib/search";

export const Route = createFileRoute("/_authenticated/renewals")({
  head: () => ({ meta: [{ title: "التجديدات | Net Lite" }, { name: "description", content: "التجديدات وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "التجديدات | Net Lite" }, { property: "og:description", content: "التجديدات وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: Renewals,
});

function Renewals() {
  const today = todayCairo();
  const now = useClock();
  const cur = currentCycle(today);
  const nxt = nextCycle(today);
  const [month, setMonth] = useState(cur.date.slice(0, 7));
  const [day, setDay] = useState<CycleDay>(cur.day);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "none" | "pending" | "paid">("all");
  const [confirmGen, setConfirmGen] = useState(false);
  const period = cycleForMonth(month, day);
  const { run, busy } = useRun();

  const cq = useQuery(renewalCustomersQuery());
  const iq = useQuery({
    queryKey: ["invoices", "period", period],
    queryFn: async () => {
      const { data, error } = await supabase.from("invoices").select("id,subscription_id,status,amount,due_date,payment_deadline_at,billing_period").eq("billing_period", period);
      if (error) throw new Error(arabicError(error));
      return data;
    },
    staleTime: 30_000,
  });

  const rows = useMemo(() => {
    const inv = new Map((iq.data ?? []).map((i) => [i.subscription_id, i]));
    return (cq.data ?? [])
      .filter((c) => c.status === "active" || c.status === "reserved")
      .flatMap((c) =>
        c.subscriptions
          .filter((s) => s.status === "active" && s.renewal_day === day)
          .map((s) => ({ c, s, inv: inv.get(s.id) ?? null })),
      );
  }, [cq.data, iq.data, day]);

  const filtered = useMemo(() => {
    const q = normalizeQuery(search);
    return rows.filter((r) => {
      if (filter === "none" && r.inv) return false;
      if (filter === "pending" && r.inv?.status !== "pending") return false;
      if (filter === "paid" && r.inv?.status !== "paid") return false;
      if (!q) return true;
      return (
        normalizeQuery(r.c.name).includes(q) ||
        [r.s.activation_number, r.s.family_number, r.c.whatsapp_number, r.c.renewal_number].some((n) => n.includes(q))
      );
    });
  }, [rows, filter, search]);
  const { visible, more } = useShowMore(filtered, `${period}|${filter}|${search}`);

  const total = rows.reduce((s, r) => s + Number(r.s.price), 0);
  const issued = rows.filter((r) => r.inv).length;
  const paid = rows.filter((r) => r.inv?.status === "paid").length;
  const isToday = period === today;
  const issue = invoiceIssueDate(period);

  return (
    <div>
      <PageHeader title="التجديدات ومواعيد الاستحقاق" subtitle="التجديد يوم 1 ويوم 15 · الفاتورة تنزل يوم 28 (لتجديد 1) ويوم 12 (لتجديد 15)" />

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
          <Segmented<"1" | "15">
            value={String(day) as "1" | "15"}
            onChange={(v) => setDay(v === "15" ? 15 : 1)}
            options={[
              { value: "1", label: "يوم 1" },
              { value: "15", label: "يوم 15" },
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
        <Card className="p-3"><p className="text-xs text-muted-foreground">خطوط مستحقة</p><Num className="text-2xl font-bold">{rows.length}</Num></Card>
        <Card className="p-3"><p className="text-xs text-muted-foreground">المتوقع</p><p className="text-lg font-bold">{money(total)}</p></Card>
        <Card className="p-3"><p className="text-xs text-muted-foreground">فواتير صادرة</p><Num className="text-2xl font-bold">{issued}</Num></Card>
        <Card className="p-3"><p className="text-xs text-muted-foreground">مدفوعة</p><Num className="text-2xl font-bold text-success">{paid}</Num></Card>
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
        {cq.isLoading || iq.isLoading ? (
          <Loading />
        ) : cq.error || iq.error ? (
          <ErrorBox error={cq.error ?? iq.error} />
        ) : filtered.length === 0 ? (
          <EmptyState title="لا توجد تجديدات في هذه الدورة" />
        ) : (
          <div className="grid gap-2 md:grid-cols-2">
            {visible.map(({ c, s, inv }) => (
              <Link key={s.id} to="/customers/$id" params={{ id: c.id }}>
                <Card className="flex items-center justify-between gap-3 p-3 hover:border-foreground/20">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 truncate font-semibold">
                      {c.is_vip && <VipCrown />}
                      {c.name}
                      {s.label && <span className="text-sm font-normal text-muted-foreground">· {s.label}</span>}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {packageLabel(s)} · {money(s.price)}
                      {c.status === "reserved" && " · محجوز"}
                    </p>
                  </div>
                  {inv ? (
                    inv.status === "paid" ? <Pill tone="success">مدفوع</Pill> : isOverdue(inv, now) ? <Pill tone="destructive">متأخر</Pill> : <Pill tone="warning">مهلة السداد</Pill>
                  ) : (
                    <Pill>لم تصدر</Pill>
                  )}
                </Card>
              </Link>
            ))}
          </div>
        )}
        {more}
      </div>

      <ConfirmDialog
        open={confirmGen}
        onOpenChange={setConfirmGen}
        title={`إصدار فواتير تجديد ${cycleLabel(period)}؟`}
        description={`ستصدر فاتورة بقيمة الباقة لكل خط نشط تجديده في هذه الدورة (بما فيهم المحجوزين)، بتاريخ نزول ${cycleLabel(issue)} وآخر موعد للسداد ${paymentDeadlineDate(issue, day)} الساعة 4:00 عصرًا بتوقيت القاهرة. لن تتكرر أي فاتورة.`}
        confirmLabel="إصدار"
        onConfirm={async () => {
          const n = await run(() => generateInvoices(period), undefined, ["invoices", "stats"]);
          if (n !== undefined) toast.success(n > 0 ? `تم إصدار ${n} فاتورة` : "كل فواتير هذه الدورة صادرة بالفعل");
        }}
      />
    </div>
  );
}
