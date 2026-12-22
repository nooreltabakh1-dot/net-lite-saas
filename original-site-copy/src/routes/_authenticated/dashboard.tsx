import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Users, CalendarPlus, AlertCircle, Wallet, CheckCircle2, BookmarkPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, ErrorBox, Num } from "@/components/app/common";
import { dashboardRenewalCountsQuery, settingsQuery, statsQuery } from "@/lib/data";
import { cycleLabel, currentCycle, money, nextCycle, todayCairo, nextInvoiceIssue } from "@/lib/rules";
import { useRenewalDays } from "@/lib/tenant-context";
import { cn } from "@/lib/utils";
import { isPlatformFeatureEnabled } from "@/lib/platform-feature-flags";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({ meta: [{ title: "لوحة التحكم | Net Lite" }, { name: "description", content: "لوحة التحكم وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "لوحة التحكم | Net Lite" }, { property: "og:description", content: "لوحة التحكم وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: Dashboard,
});

function Stat({ icon: Icon, label, value, tone, to }: { icon: typeof Users; label: string; value: React.ReactNode; tone?: string; to?: string }) {
  const body = (
    <Card className="nl-dashboard-stat h-full overflow-hidden border-white/45 bg-background/55 p-3 shadow-[0_8px_22px_rgba(0,0,0,0.05),inset_0_1px_0_rgba(255,255,255,0.62)] backdrop-blur-xl transition-all duration-300 hover:-translate-y-0.5 hover:border-primary/25 hover:shadow-[0_12px_28px_rgba(0,0,0,0.08)] dark:border-white/10 dark:bg-background/35">
      <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground sm:text-sm">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-primary/10 bg-primary/8 text-primary shadow-inner"><Icon className="size-4" /></span>
        <span className="truncate font-semibold">{label}</span>
      </div>
      <div className={cn("mt-2 break-words text-2xl font-extrabold tracking-tight sm:text-[1.7rem]", tone)}>{value}</div>
    </Card>
  );
  return to ? (
    <Link to={to as "/dashboard"} className="block min-w-0">
      {body}
    </Link>
  ) : (
    body
  );
}

function Dashboard() {
  const stats = useQuery(statsQuery());
  const settings = useQuery(settingsQuery());
  // Unpaid invoices only show a payment block when the merchant has set a number.
  const needsPaymentNumber = Boolean(settings.data) && !settings.data?.payment_numbers?.trim();
  const renewalOverviewFlag = useQuery({
    queryKey: ["platform-feature-enabled", "renewal_overview_card"],
    queryFn: () => isPlatformFeatureEnabled("renewal_overview_card"),
    staleTime: 30_000,
    retry: false,
  });
  // This dataset also powers the always-visible next-cycle dashboard counter.
  const { days } = useRenewalDays();
  const renewalCounts = useQuery(dashboardRenewalCountsQuery(days));
  const today = todayCairo();
  const next = nextCycle(today, days);
  const cur = currentCycle(today, days);
  const nextInv = nextInvoiceIssue(today, days);

  const s = stats.data;

  const dueToday = renewalCounts.data?.todayCount ?? 0;
  const nextCount = renewalCounts.data?.nextCount ?? 0;

  return (
    <div className="space-y-3">
      <section className="relative overflow-hidden rounded-2xl border border-white/45 bg-[radial-gradient(ellipse_at_top_right,rgba(255,255,255,0.78),transparent_58%),linear-gradient(125deg,rgba(220,245,241,0.76),rgba(238,244,249,0.72)_52%,rgba(255,255,255,0.58))] px-3 py-2.5 shadow-[0_8px_22px_rgba(0,0,0,0.05),inset_0_1px_0_rgba(255,255,255,0.75)] backdrop-blur-2xl sm:px-4 sm:py-3 dark:border-white/10 dark:bg-[radial-gradient(ellipse_at_top_right,rgba(255,255,255,0.12),transparent_58%),linear-gradient(125deg,rgba(25,68,65,0.58),rgba(25,43,56,0.72)_52%,rgba(20,28,39,0.68))]">
        <div className="pointer-events-none absolute -left-10 -top-12 size-28 rounded-full bg-primary/10 blur-3xl" />
        <div className="relative min-w-0">
          <h1 className="text-lg font-extrabold tracking-tight sm:text-xl">الرئيسية</h1>
          <p className="mt-0.5 text-[11px] leading-5 text-muted-foreground sm:text-xs">
            اليوم {cycleLabel(today)} · {nextInv.issue === today ? "الفواتير تنزل اليوم" : `الفواتير القادمة تنزل ${cycleLabel(nextInv.issue)}`} (لتجديد {cycleLabel(nextInv.period)})
          </p>
        </div>
      </section>

      {stats.error && <ErrorBox error={stats.error} onRetry={() => stats.refetch()} />}
      {renewalCounts.error && <ErrorBox error={renewalCounts.error} onRetry={() => renewalCounts.refetch()} />}
      {settings.error && <ErrorBox error={settings.error} onRetry={() => settings.refetch()} />}

      {needsPaymentNumber && (
        <Card role="status" className="border-warning/35 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold">ضيف رقم الدفع بتاعك</p>
              <p className="mt-1 text-xs text-muted-foreground">فواتير العملاء مش هتعرض أي طريقة دفع لحد ما تكتب رقم InstaPay أو المحفظة في الإعدادات.</p>
            </div>
            <Button size="sm" variant="outline" asChild>
              <Link to="/settings">افتح الإعدادات</Link>
            </Button>
          </div>
        </Card>
      )}

      {renewalOverviewFlag.isError && (
        <Card role="status" className="border-destructive/30 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-destructive">تعذر التحقق من حالة التحديث التجريبي</p>
              <p className="mt-1 text-xs text-muted-foreground">باقي لوحة التحكم تعمل بشكل طبيعي. حاول إعادة التحقق لعرض ملخص متابعة التجديدات إذا كان مفعّلًا لحسابك.</p>
            </div>
            <Button size="sm" variant="outline" onClick={() => void renewalOverviewFlag.refetch()}>إعادة المحاولة</Button>
          </div>
        </Card>
      )}

      <div className="nl-dashboard-layout" aria-busy={stats.isLoading}>
        {s ? (
          <>
            <Stat icon={Users} label="العملاء النشطون" value={<Num>{s.active_customers}</Num>} to="/customers" />
            <Stat icon={CalendarPlus} label={`الدورة القادمة (${next.day})`} value={renewalCounts.error ? <span className="text-muted-foreground">—</span> : <Num>{nextCount}</Num>} to="/renewals" />
            <Stat icon={BookmarkPlus} label="محجوزون" value={<Num>{s.reserved_customers}</Num>} tone="text-info" to="/bookings" />
            <Stat icon={AlertCircle} label="عملاء غير مسددين" value={<Num>{s.debtors}</Num>} tone="text-warning" to="/debts" />
            <Stat icon={CheckCircle2} label="فواتير مدفوعة هذا الشهر" value={<Num>{s.paid_count_month}</Num>} tone="text-success" to="/invoices" />
            <Stat icon={Users} label="الخطوط النشطة" value={<Num>{s.active_lines}</Num>} />
            <Stat icon={Wallet} label="المحصّل هذا الشهر" value={money(s.paid_amount_month)} tone="text-success" />
            <Stat icon={Wallet} label="إجمالي المبالغ المنتظرة" value={money(s.pending_amount)} tone="text-warning" />
          </>
        ) : stats.isLoading ? (
          Array.from({ length: 8 }, (_, index) => (
            <Card key={index} className="nl-dashboard-stat h-full min-h-[5.5rem] animate-pulse p-3">
              <div className="h-3 w-24 rounded bg-muted" />
              <div className="mt-3 h-7 w-16 rounded bg-muted" />
            </Card>
          ))
        ) : null}
      </div>

      {renewalOverviewFlag.data === true && !renewalCounts.isLoading && !renewalCounts.error && (
        <Card className="space-y-2 border-primary/30 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold text-primary">ميزة تجريبية</p>
              <h2 className="text-base font-bold">ملخص متابعة التجديدات</h2>
            </div>
            <span className="rounded-full bg-muted px-2 py-1 text-[10px] text-muted-foreground">نسخة اختبار</span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-center">
            <div className="rounded-lg bg-muted/60 p-2">
              <p className="text-xs text-muted-foreground">تجديدات اليوم</p>
              <p className="mt-1 text-xl font-bold">{dueToday}</p>
            </div>
            <div className="rounded-lg bg-muted/60 p-2">
              <p className="text-xs text-muted-foreground">الدورة القادمة</p>
              <p className="mt-1 text-xl font-bold">{nextCount}</p>
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">الأرقام محسوبة من بيانات نشاطك الحالية، ويمكنك فتح التفاصيل من قسم التجديدات أو المديونيات.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" asChild><Link to="/renewals">تفاصيل التجديدات</Link></Button>
          </div>
        </Card>
      )}
    </div>
  );
}
