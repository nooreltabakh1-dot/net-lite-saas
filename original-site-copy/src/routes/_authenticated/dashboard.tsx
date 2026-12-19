
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Users, CalendarPlus, AlertCircle, Wallet, CheckCircle2, BookmarkPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, ErrorBox, Loading, Num } from "@/components/app/common";
import { dashboardRenewalCountsQuery, statsQuery } from "@/lib/data";
import { cycleLabel, currentCycle, money, nextCycle, todayCairo, parseISO, nextInvoiceIssue } from "@/lib/rules";
import { cn } from "@/lib/utils";
import { isPlatformFeatureEnabled } from "@/lib/platform-feature-flags";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({ meta: [{ title: "لوحة التحكم | Net Lite" }, { name: "description", content: "لوحة التحكم وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "لوحة التحكم | Net Lite" }, { property: "og:description", content: "لوحة التحكم وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: Dashboard,
});

function Stat({ icon: Icon, label, value, tone, to }: { icon: typeof Users; label: string; value: React.ReactNode; tone?: string; to?: string }) {
  const body = (
    <Card className="nl-dashboard-stat h-full overflow-hidden border-white/45 bg-background/55 shadow-[0_10px_28px_rgba(0,0,0,0.055),inset_0_1px_0_rgba(255,255,255,0.62)] backdrop-blur-xl transition-all duration-300 hover:-translate-y-0.5 hover:border-primary/25 hover:shadow-[0_14px_34px_rgba(0,0,0,0.09)] dark:border-white/10 dark:bg-background/35">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <span className="flex size-9 items-center justify-center rounded-xl border border-primary/10 bg-primary/8 text-primary shadow-inner"><Icon className="size-4" /></span>
        <span className="font-semibold">{label}</span>
      </div>
      <div className={cn("mt-4 text-3xl font-extrabold tracking-tight", tone)}>{value}</div>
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
  const renewalOverviewFlag = useQuery({
    queryKey: ["platform-feature-enabled", "renewal_overview_card"],
    queryFn: () => isPlatformFeatureEnabled("renewal_overview_card"),
    staleTime: 30_000,
    retry: false,
  });
  // This dataset also powers the always-visible next-cycle dashboard counter.
  const renewalCounts = useQuery(dashboardRenewalCountsQuery());
  const today = todayCairo();
  const todayDay = parseISO(today).d;
  const next = nextCycle(today);
  const cur = currentCycle(today);
  const nextInv = nextInvoiceIssue(today);

  if (stats.isLoading) return <Loading />;
  if (stats.error) return <ErrorBox error={stats.error} onRetry={() => stats.refetch()} />;
  const s = stats.data!;

  const activeLines = (renewalCounts.data ?? []).flatMap((customer) =>
    customer.subscriptions.filter((line) => line.status === "active"),
  );
  const dueToday = todayDay === 1 || todayDay === 15 ? activeLines.filter((l) => l.renewal_day === todayDay).length : 0;
  const nextCount = activeLines.filter((l) => l.renewal_day === next.day).length;

  return (
    <div>
      <section className="relative mb-4 overflow-hidden rounded-2xl border border-white/45 bg-[radial-gradient(ellipse_at_top_right,rgba(255,255,255,0.78),transparent_58%),linear-gradient(125deg,rgba(220,245,241,0.76),rgba(238,244,249,0.72)_52%,rgba(255,255,255,0.58))] p-3 shadow-[0_10px_28px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.75)] backdrop-blur-2xl sm:p-4 dark:border-white/10 dark:bg-[radial-gradient(ellipse_at_top_right,rgba(255,255,255,0.12),transparent_58%),linear-gradient(125deg,rgba(25,68,65,0.58),rgba(25,43,56,0.72)_52%,rgba(20,28,39,0.68))]">
        <div className="pointer-events-none absolute -left-10 -top-12 size-32 rounded-full bg-primary/10 blur-3xl" />
        <div className="relative min-w-0">
          <h1 className="text-xl font-extrabold tracking-tight sm:text-2xl">الرئيسية</h1>
          <p className="mt-1 text-xs leading-5 text-muted-foreground sm:text-sm">
            اليوم {cycleLabel(today)} · {nextInv.issue === today ? "الفواتير تنزل اليوم" : `الفواتير القادمة تنزل ${cycleLabel(nextInv.issue)}`} (لتجديد {cycleLabel(nextInv.period)})
          </p>
        </div>
      </section>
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
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        <Stat icon={Users} label="العملاء النشطون" value={<Num>{s.active_customers}</Num>} to="/customers" />
        <Stat icon={CalendarPlus} label={`الدورة القادمة (${next.day})`} value={<Num>{nextCount}</Num>} to="/renewals" />
        <Stat icon={BookmarkPlus} label="محجوزون" value={<Num>{s.reserved_customers}</Num>} tone="text-info" to="/bookings" />
        <Stat icon={AlertCircle} label="عملاء غير مسددين" value={<Num>{s.debtors}</Num>} tone="text-warning" to="/debts" />
        <Stat icon={CheckCircle2} label="فواتير مدفوعة هذا الشهر" value={<Num>{s.paid_count_month}</Num>} tone="text-success" to="/invoices" />
        <Stat icon={Users} label="الخطوط النشطة" value={<Num>{s.active_lines}</Num>} to="/subscriptions" />
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-2">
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

      <div className="mt-4 grid grid-cols-2 gap-3">
        <Button size="lg" asChild>
          <Link to="/renewals">عرض التجديدات</Link>
        </Button>
        <Button size="lg" variant="outline" asChild>
          <Link to="/debts">المديونيات</Link>
        </Button>
      </div>

      {renewalOverviewFlag.data === true && !renewalCounts.isLoading && (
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
          </div>
          <p className="text-xs text-muted-foreground">الأرقام محسوبة من بيانات نشاطك الحالية، ويمكنك فتح التفاصيل من قسم التجديدات أو المديونيات.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" asChild><Link to="/renewals">تفاصيل التجديدات</Link></Button>
          </div>
        </Card>
      )}

    </div>
  );
}
