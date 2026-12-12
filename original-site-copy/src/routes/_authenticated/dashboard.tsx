import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Users, CalendarClock, CalendarPlus, AlertCircle, Clock, Wallet, CheckCircle2, BookmarkPlus, Plus, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, ErrorBox, Loading, Num, PageHeader } from "@/components/app/common";
import { CustomerDialog } from "@/components/app/customer-dialog";
import { customersQuery, openInvoicesQuery, statsQuery } from "@/lib/data";
import { cycleLabel, currentCycle, money, nextCycle, todayCairo, isOverdue, parseISO, nextInvoiceIssue } from "@/lib/rules";
import { useClock } from "@/components/app/use-clock";
import { cn } from "@/lib/utils";
import { isPlatformFeatureEnabled } from "@/lib/platform-feature-flags";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({ meta: [{ title: "لوحة التحكم | Net Lite" }, { name: "description", content: "لوحة التحكم وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "لوحة التحكم | Net Lite" }, { property: "og:description", content: "لوحة التحكم وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: Dashboard,
});

function Stat({ icon: Icon, label, value, tone, to }: { icon: typeof Users; label: string; value: React.ReactNode; tone?: string; to?: string }) {
  const body = (
    <Card className="h-full transition-colors hover:border-foreground/20">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Icon className="size-4" />
        {label}
      </div>
      <div className={cn("mt-3 text-3xl font-bold", tone)}>{value}</div>
    </Card>
  );
  return to ? (
    <Link to={to as "/dashboard"} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

function Dashboard() {
  const stats = useQuery(statsQuery());
  const customers = useQuery(customersQuery());
  const open = useQuery(openInvoicesQuery());
  const renewalOverviewFlag = useQuery({
    queryKey: ["platform-feature-enabled", "renewal_overview_card"],
    queryFn: () => isPlatformFeatureEnabled("renewal_overview_card"),
    staleTime: 30_000,
    retry: false,
  });
  const [add, setAdd] = useState(false);
  const today = todayCairo();
  const now = useClock();
  const todayDay = parseISO(today).d;
  const next = nextCycle(today);
  const cur = currentCycle(today);
  const nextInv = nextInvoiceIssue(today);

  if (stats.isLoading) return <Loading />;
  if (stats.error) return <ErrorBox error={stats.error} onRetry={() => stats.refetch()} />;
  const s = stats.data!;

  const activeLines = (customers.data ?? []).flatMap((c) =>
    c.status === "archived" ? [] : c.subscriptions.filter((l) => l.status === "active"),
  );
  const dueToday = todayDay === 1 || todayDay === 15 ? activeLines.filter((l) => l.renewal_day === todayDay).length : 0;
  const nextCount = activeLines.filter((l) => l.renewal_day === next.day).length;
  const overdueInvoices = (open.data ?? []).filter((i) => isOverdue(i, now) && i.customer?.status !== "archived");
  const overdueList = overdueInvoices.slice(0, 6);

  return (
    <div>
      <PageHeader
        title="لوحة التحكم"
        subtitle={`اليوم ${cycleLabel(today)} · ${nextInv.issue === today ? "الفواتير تنزل اليوم" : `الفواتير القادمة تنزل ${cycleLabel(nextInv.issue)}`} (لتجديد ${cycleLabel(nextInv.period)})`}
        action={
          <Button onClick={() => setAdd(true)}>
            <Plus /> <span className="hidden sm:inline">عميل جديد</span>
          </Button>
        }
      />
      {renewalOverviewFlag.isError && (
        <Card role="status" className="mb-3 border-destructive/30">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold text-destructive">تعذر التحقق من حالة التحديث التجريبي</p>
              <p className="mt-1 text-sm text-muted-foreground">باقي لوحة التحكم تعمل بشكل طبيعي. حاول إعادة التحقق لعرض ملخص متابعة التجديدات إذا كان مفعّلًا لحسابك.</p>
            </div>
            <Button size="sm" variant="outline" onClick={() => void renewalOverviewFlag.refetch()}>إعادة المحاولة</Button>
          </div>
        </Card>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat icon={Users} label="العملاء النشطون" value={<Num>{s.active_customers}</Num>} to="/customers" />
        <Stat icon={CalendarClock} label="تجديدات اليوم" value={<Num>{dueToday}</Num>} tone="text-info" to="/renewals" />
        <Stat icon={CalendarPlus} label={`الدورة القادمة (${next.day})`} value={<Num>{nextCount}</Num>} to="/renewals" />
        <Stat icon={BookmarkPlus} label="محجوزون" value={<Num>{s.reserved_customers}</Num>} tone="text-info" to="/bookings" />
        <Stat icon={AlertCircle} label="عملاء غير مسددين" value={<Num>{s.debtors}</Num>} tone="text-warning" to="/debts" />
        <Stat icon={Clock} label="فواتير متأخرة" value={<Num>{(open.data ?? []).filter((i) => isOverdue(i, now) && i.customer?.status !== "archived").length}</Num>} tone="text-destructive" to="/debts" />
        <Stat icon={CheckCircle2} label="فواتير مدفوعة هذا الشهر" value={<Num>{s.paid_count_month}</Num>} tone="text-success" to="/invoices" />
        <Stat icon={Users} label="الخطوط النشطة" value={<Num>{s.active_lines}</Num>} to="/subscriptions" />
      </div>

      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <Card>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Wallet className="size-4" /> المحصّل هذا الشهر
          </div>
          <div className="mt-3 text-3xl font-bold text-success">{money(s.paid_amount_month)}</div>
        </Card>
        <Card>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Wallet className="size-4" /> إجمالي المبالغ المنتظرة
          </div>
          <div className="mt-3 text-3xl font-bold text-warning">{money(s.pending_amount)}</div>
        </Card>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <Button size="lg" asChild>
          <Link to="/renewals">عرض التجديدات</Link>
        </Button>
        <Button size="lg" variant="outline" asChild>
          <Link to="/debts">المديونيات</Link>
        </Button>
      </div>

      {renewalOverviewFlag.data === true && !customers.isLoading && !open.isLoading && (
        <Card className="mt-6 space-y-3 border-primary/30">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-primary">ميزة تجريبية</p>
              <h2 className="text-lg font-bold">ملخص متابعة التجديدات</h2>
            </div>
            <span className="rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground">نسخة اختبار</span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg bg-muted/60 p-3">
              <p className="text-xs text-muted-foreground">تجديدات اليوم</p>
              <p className="mt-1 text-2xl font-bold">{dueToday}</p>
            </div>
            <div className="rounded-lg bg-muted/60 p-3">
              <p className="text-xs text-muted-foreground">الدورة القادمة</p>
              <p className="mt-1 text-2xl font-bold">{nextCount}</p>
            </div>
            <div className="rounded-lg bg-muted/60 p-3">
              <p className="text-xs text-muted-foreground">فواتير متأخرة</p>
              <p className="mt-1 text-2xl font-bold text-destructive">{overdueInvoices.length}</p>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">الأرقام محسوبة من بيانات نشاطك الحالية، ويمكنك فتح التفاصيل من قسم التجديدات أو المديونيات.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" asChild><Link to="/renewals">تفاصيل التجديدات</Link></Button>
            <Button size="sm" variant="outline" asChild><Link to="/debts">متابعة المتأخرات</Link></Button>
          </div>
        </Card>
      )}

      <section className="mt-6">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-bold">أحدث الفواتير المتأخرة</h2>
          <Link to="/debts" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            الكل <ArrowLeft className="size-4" />
          </Link>
        </div>
        {overdueList.length === 0 ? (
          <Card className="text-sm text-muted-foreground">لا توجد فواتير متأخرة 👌</Card>
        ) : (
          <div className="space-y-2">
            {overdueList.map((i) => (
              <Link key={i.id} to="/customers/$id" params={{ id: i.customer_id }} className="block">
                <Card className="flex items-center justify-between gap-3 p-3 hover:border-foreground/20">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{i.customer?.name}</p>
                    <p className="text-xs text-muted-foreground">
                      استحقاق {cycleLabel(i.due_date)}
                    </p>
                  </div>
                  <span className="font-bold text-destructive">{money(i.amount)}</span>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </section>
      <CustomerDialog open={add} onOpenChange={setAdd} />
    </div>
  );
}
