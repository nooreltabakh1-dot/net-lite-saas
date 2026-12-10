import { useEffect, useState } from "react";
import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  LayoutDashboard, Store, ClipboardList, Bot, LogOut, Moon, Sun, ShieldCheck,
  LayoutGrid, Users, CalendarClock, Wallet, Menu, Layers, BookmarkPlus, FileText, CreditCard,
  Network, Search, Archive, Tags, Settings, ShieldAlert, MessageCircle, Bug,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Logo } from "@/components/app/logo";
import { Loading } from "@/components/app/common";
import { generateDueInvoices } from "@/lib/actions";
import { refreshData } from "@/lib/data";
import { OfflineSecurityGate } from "@/components/app/offline-security-gate";
import { OfflineConflictReview } from "@/components/app/offline-conflict-review";
import { readOfflineCustomerMutations, resolveOfflineCustomerScope } from "@/lib/offline-customer-cache";
import { syncOfflineCustomerMutations } from "@/lib/offline-customer-sync";
import { todayCairo } from "@/lib/rules";
import { isNetworkUnavailable, readOfflineAppState, writeOfflineAppState } from "@/lib/offline-app-state";

const items = [
  { to: "/platform", label: "نظرة عامة", icon: LayoutDashboard },
  { to: "/platform/tenants", label: "إدارة التجار", icon: Store },
  { to: "/platform/applications", label: "طلبات الانضمام", icon: ClipboardList },
  { to: "/platform/subscriptions", label: "اشتراكات التجار", icon: CreditCard },
  { to: "/assistant", label: "المساعد الذكي", icon: Bot },
];

export function PlatformShell() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);
  async function signOut() {
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) { toast.error("تعذر تسجيل الخروج. حاول مرة أخرى."); return; }
    navigate({ to: "/auth", replace: true });
  }
  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem("nl-theme", next ? "dark" : "light");
  }
  return (
    <div className="min-h-dvh bg-background">
      <aside className="fixed inset-y-0 start-0 z-30 hidden w-64 flex-col border-e bg-sidebar lg:flex">
        <div className="flex h-16 items-center border-b px-5"><Logo /></div>
        <div className="border-b px-5 py-4">
          <div className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="size-4 text-primary" /> إدارة المنصة</div>
          <p className="mt-1 text-xs text-muted-foreground">حساب مالك المنصة</p>
        </div>
        <nav className="flex-1 space-y-1 p-3">
          {items.map((item) => (
            <Link key={item.to} to={item.to as "/platform"} className={cn("flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium", (path === item.to || (item.to !== "/platform" && path.startsWith(item.to))) ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground")}>
              <item.icon className="size-4" />{item.label}
            </Link>
          ))}
        </nav>
        <div className="flex gap-2 border-t p-3">
          <Button variant="outline" size="icon" onClick={toggleTheme} aria-label="الوضع الليلي">{dark ? <Sun /> : <Moon />}</Button>
          <Button variant="outline" className="flex-1" onClick={signOut}><LogOut /> تسجيل الخروج</Button>
        </div>
      </aside>
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b bg-background/90 px-4 backdrop-blur lg:hidden">
        <div className="flex items-center gap-2"><Logo /><span className="text-xs font-semibold">إدارة المنصة</span></div>
        <div className="flex gap-1"><Button variant="ghost" size="icon" onClick={toggleTheme}>{dark ? <Sun /> : <Moon />}</Button><Button variant="ghost" size="icon" onClick={signOut}><LogOut /></Button></div>
      </header>
      <main className="pb-8 lg:ms-64">
        <div className="mx-auto max-w-6xl px-4 py-5 md:px-6 md:py-8">
          <OfflineNotice />
          <Outlet />
        </div>
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        {items.map((item) => <Link key={item.to} to={item.to as "/platform"} className={cn("flex flex-col items-center gap-1 py-2 text-[10px] font-medium", (path === item.to || (item.to !== "/platform" && path.startsWith(item.to))) ? "text-foreground" : "text-muted-foreground")}><item.icon className="size-5" />{item.label}</Link>)}
      </nav>
    </div>
  );
}

export function AppShell() {
  const owner = useQuery({
    queryKey: ["is-platform-owner"],
    queryFn: async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData.session?.user.id;
      try {
        const { data, error } = await supabase.rpc("is_owner");
        if (error) throw error;
        const isOwner = data === true;
        if (userId) writeOfflineAppState(userId, { isPlatformOwner: isOwner });
        return isOwner;
      } catch (error) {
        const cached = userId ? readOfflineAppState(userId) : null;
        if (cached?.isPlatformOwner !== undefined && ((typeof navigator !== "undefined" && !navigator.onLine) || isNetworkUnavailable(error))) return cached.isPlatformOwner;
        throw error;
      }
    },
    networkMode: "always",
    staleTime: 30_000,
    refetchOnReconnect: true,
  });
  if (owner.isLoading) return <Loading />;
  if (owner.error) return <div className="p-6 text-center text-sm text-destructive">تعذر التحقق من صلاحيات الحساب. حدّث الصفحة أو سجّل الدخول مرة أخرى.</div>;
  return owner.data ? <PlatformShell /> : <TenantAppShell />;
}

type NavItem = { to: string; label: string; icon: typeof Users };

const NAV: NavItem[] = [
  { to: "/dashboard", label: "الرئيسية", icon: LayoutGrid },
  { to: "/customers", label: "العملاء", icon: Users },
  { to: "/subscriptions", label: "الاشتراكات", icon: Layers },
  { to: "/bookings", label: "الحجوزات والتفعيل", icon: BookmarkPlus },
  { to: "/renewals", label: "التجديدات", icon: CalendarClock },
  { to: "/invoices", label: "الفواتير", icon: FileText },
  { to: "/debts", label: "المديونيات", icon: Wallet },
  { to: "/groups", label: "خطوط العائله", icon: Network },
  { to: "/search", label: "البحث المتقدم", icon: Search },
  { to: "/archive", label: "الأرشيف", icon: Archive },
  { to: "/packages", label: "الباقات والأسعار", icon: Tags },
  { to: "/settings", label: "الإعدادات", icon: Settings },
  { to: "/subscription", label: "اشتراك المنصة", icon: CreditCard },
  { to: "/assistant", label: "المساعد الذكي", icon: MessageCircle },
];

const BOTTOM: NavItem[] = [NAV[0]!, NAV[1]!, NAV[4]!, NAV[6]!];
const MORE_NAV = NAV.filter((item) => item.to !== "/subscriptions" && item.to !== "/search" && item.to !== "/settings" && item.to !== "/subscription" && item.to !== "/invoices" && !BOTTOM.some((bottomItem) => bottomItem.to === item.to));
const MORE_EXTRA = { to: "/report-issue", label: "الإبلاغ عن مشكلة", icon: Bug };

function isActive(path: string, to: string) {
  return path === to || path.startsWith(to + "/");
}

function OfflineNotice() {
  const [online, setOnline] = useState<boolean | null>(null);
  const [pending, setPending] = useState(0);
  const [conflicts, setConflicts] = useState(0);

  useEffect(() => {
    let active = true;
    const refreshQueue = async () => {
      try {
        const scope = await resolveOfflineCustomerScope();
        if (!scope) return;
        const queue = await readOfflineCustomerMutations(scope);
        if (!active) return;
        setPending(queue.filter((item) => item.state === "pending").length);
        setConflicts(queue.filter((item) => item.state === "conflict").length);
      } catch {
        // Queue status is informational; it must not block the app shell.
      }
    };
    const update = () => {
      setOnline(navigator.onLine);
      void refreshQueue();
    };
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    window.addEventListener("nl:offline-unlocked", refreshQueue);
    window.addEventListener("nl:offline-queue-updated", refreshQueue);
    return () => {
      active = false;
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      window.removeEventListener("nl:offline-unlocked", refreshQueue);
      window.removeEventListener("nl:offline-queue-updated", refreshQueue);
    };
  }, []);

  if (online !== false && pending === 0 && conflicts === 0) return null;

  return (
    <div role="status" className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm leading-6 text-amber-900 dark:text-amber-200">
      {online === false
        ? "أنت غير متصل بالإنترنت. يمكنك تعديل بيانات عميل سبق تحميله أو أرشفته أو استرجاعه أو حذفه؛ تُحفظ هذه العمليات مشفّرة على الجهاز. إضافة عميل أو خط أو فاتورة وخدمات واتساب تحتاج اتصالًا بالإنترنت."
        : "اتصال الإنترنت متاح."}
      {pending > 0 && <p className="mt-1 font-semibold">عمليات تنتظر المزامنة: {pending}</p>}
      {conflicts > 0 && <p className="mt-1 font-semibold">عمليات متعارضة تحتاج مراجعة: {conflicts}. لم يتم استبدال بيانات الخادم.</p>}
    </div>
  );
}

function useOwnerCheck() {
  return useQuery({
    queryKey: ["is-tenant-admin"],
    queryFn: async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData.session?.user.id;
      try {
        const { data, error } = await supabase.rpc("is_tenant_admin");
        if (error) throw error;
        const isAdmin = data === true;
        if (userId) writeOfflineAppState(userId, { isTenantAdmin: isAdmin });
        return isAdmin;
      } catch (error) {
        const cached = userId ? readOfflineAppState(userId) : null;
        if (cached?.isTenantAdmin !== undefined && ((typeof navigator !== "undefined" && !navigator.onLine) || isNetworkUnavailable(error))) return cached.isTenantAdmin;
        throw error;
      }
    },
    networkMode: "always",
    staleTime: 30_000,
    refetchOnReconnect: true,
  });
}

function TenantAppShell() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [more, setMore] = useState(false);
  const [dark, setDark] = useState(false);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const owner = useOwnerCheck();
  const platformSubscription = useQuery({
    queryKey: ["merchant-platform-subscription-shell"],
    queryFn: async () => {
      const { data: tenantId, error: tenantError } = await supabase.rpc("current_tenant_id");
      if (tenantError) throw tenantError;
      if (!tenantId) return null;
      const { data, error } = await (supabase as any).from("platform_subscriptions").select("status,customer_limit,starts_at,ends_at").eq("tenant_id", tenantId).maybeSingle();
      if (error) throw error;
      return data;
    },
    staleTime: 60_000,
  });
  const tenantStatus = useQuery({
    queryKey: ["current-user-tenant-status"],
    queryFn: async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData.session?.user.id;
      try {
        const { data, error } = await supabase.rpc("current_user_tenant_status");
        if (error) throw error;
        const status = data as string | null;
        if (userId) writeOfflineAppState(userId, { tenantStatus: status });
        return status;
      } catch (error) {
        const cached = userId ? readOfflineAppState(userId) : null;
        if (cached && "tenantStatus" in cached && ((typeof navigator !== "undefined" && !navigator.onLine) || isNetworkUnavailable(error))) return cached.tenantStatus ?? null;
        throw error;
      }
    },
    networkMode: "always",
    staleTime: 30_000,
    refetchOnReconnect: true,
  });

  const subscriptionEndMs = platformSubscription.data?.ends_at ? new Date(platformSubscription.data.ends_at).getTime() : 0;
  const subscriptionStartMs = platformSubscription.data?.starts_at ? new Date(platformSubscription.data.starts_at).getTime() : 0;
  const subscriptionExpired = !!subscriptionEndMs && subscriptionEndMs <= Date.now();
  const subscriptionActive = platformSubscription.data?.status === "active" && !!subscriptionEndMs && !subscriptionExpired;
  const subscriptionDaysLeft = subscriptionActive ? Math.max(0, Math.ceil((subscriptionEndMs - Date.now()) / 86400000)) : 0;
  const subscriptionProgress = subscriptionActive && subscriptionStartMs < subscriptionEndMs
    ? Math.min(100, Math.max(0, ((Date.now() - subscriptionStartMs) / (subscriptionEndMs - subscriptionStartMs)) * 100))
    : 0;

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  useEffect(() => {
    let running = false;
    let disposed = false;
    const syncNow = async () => {
      if (running || !navigator.onLine || disposed) return;
      running = true;
      try {
        const scope = await resolveOfflineCustomerScope();
        if (!scope || disposed) return;
        const result = await syncOfflineCustomerMutations(scope);
        if (disposed) return;
        if (result.synced > 0) {
          await qc.invalidateQueries({ queryKey: ["customers"] });
          toast.success(`تمت مزامنة ${result.synced} عملية محفوظة على الجهاز`);
        }
        if (result.conflicts > 0) {
          toast.warning(`توجد ${result.conflicts} عملية متعارضة تحتاج مراجعة، ولم يتم استبدال بيانات الخادم`);
        }
      } catch (error) {
        console.warn("Net Lite offline sync paused", error);
      } finally {
        running = false;
      }
    };
    const onOnline = () => { void syncNow(); };
    const onUnlocked = () => { void syncNow(); };
    window.addEventListener("online", onOnline);
    window.addEventListener("nl:offline-unlocked", onUnlocked);
    void syncNow();
    return () => {
      disposed = true;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("nl:offline-unlocked", onUnlocked);
    };
  }, [qc]);

  // Issue invoices for renewal cycles that are due (idempotent; once per day per device).
  useEffect(() => {
    if (!owner.data || !navigator.onLine) return;
    const key = `nl-gen-${todayCairo()}`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
    generateDueInvoices()
      .then((n) => {
        if (n > 0) {
          toast.success(`تم إصدار ${n} فاتورة جديدة لمواعيد التجديد`);
          void refreshData(qc, ["invoices", "stats"]);
        }
      })
      .catch(() => sessionStorage.removeItem(key));
  }, [owner.data, qc]);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem("nl-theme", next ? "dark" : "light");
  }

  async function signOut() {
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) { toast.error("تعذر تسجيل الخروج. حاول مرة أخرى."); return; }
    await qc.cancelQueries();
    qc.clear();
    navigate({ to: "/auth", replace: true });
  }

  return (
    <div className="min-h-dvh bg-background">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 start-0 z-30 hidden w-64 flex-col border-e bg-sidebar lg:flex no-print">
        <div className="flex h-16 items-center border-b px-5">
          <Logo />
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto p-3">
          {NAV.map((n) => (
            <Link
              key={n.to}
              to={n.to}
              className={cn(
                "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors",
                isActive(path, n.to) ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              <n.icon className="size-4" />
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="flex gap-2 border-t p-3">
          <Button variant="outline" size="icon" onClick={toggleTheme} aria-label="الوضع الليلي">
            {dark ? <Sun /> : <Moon />}
          </Button>
          <Button variant="outline" className="flex-1" onClick={signOut}>
            <LogOut /> تسجيل الخروج
          </Button>
        </div>
      </aside>

      {/* Mobile header */}
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b bg-background/90 px-4 backdrop-blur lg:hidden no-print">
        <Link to="/dashboard">
          <Logo />
        </Link>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" asChild aria-label="البحث">
            <Link to="/search">
              <Search />
            </Link>
          </Button>
          <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label="الوضع الليلي">
            {dark ? <Sun /> : <Moon />}
          </Button>
          <Button variant="ghost" size="icon" asChild aria-label="الإعدادات">
            <Link to="/settings">
              <Settings />
            </Link>
          </Button>
        </div>
      </header>

      <main className="pb-28 lg:ms-64 lg:pb-10">
        <div className="mx-auto max-w-5xl px-4 py-5 md:px-6 md:py-8">
          {owner.isLoading || (owner.data === false && tenantStatus.isLoading) ? (
            <Loading />
          ) : owner.data === false && tenantStatus.data === "suspended" ? (
            <div className="mx-auto mt-10 max-w-md rounded-2xl border bg-card p-6 text-center">
              <ShieldAlert className="mx-auto mb-3 size-9 text-destructive" />
              <h1 className="text-lg font-bold">تم إيقاف حسابك من قِبل إدارة المنصة</h1>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                تم إيقاف نشاطك مؤقتًا، ولذلك لن تتمكن من استخدام لوحة التحكم حاليًا. يُرجى التواصل مع إدارة المنصة للاستفسار.
              </p>
              <Button className="mt-5" variant="outline" onClick={signOut}>
                تسجيل الخروج
              </Button>
            </div>
          ) : owner.data === false ? (
            <div className="mx-auto mt-10 max-w-md rounded-2xl border bg-card p-6 text-center">
              <ShieldAlert className="mx-auto mb-3 size-8 text-destructive" />
              <p className="font-semibold">هذا الحساب غير مصرح له بالدخول إلى لوحة التحكم.</p>
              <Button className="mt-4" variant="outline" onClick={signOut}>
                تسجيل الخروج
              </Button>
            </div>
          ) : (
            <>
              {!platformSubscription.isLoading && !platformSubscription.error && (
                <Link
                  to="/subscription"
                  aria-label="فتح تفاصيل اشتراك المنصة وتجديده أو زيادة عدد العملاء"
                  className={cn(
                    "mb-3 block rounded-lg border px-3 py-2 transition-colors hover:bg-accent/60",
                    subscriptionExpired ? "border-destructive/30 bg-destructive/5" : "bg-card/70",
                  )}
                >
                  <div className="flex min-w-0 items-center justify-between gap-3 text-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <CreditCard className={cn("size-3.5 shrink-0", subscriptionExpired ? "text-destructive" : "text-muted-foreground")} />
                      <span className="truncate font-semibold">
                        {subscriptionExpired ? "الاشتراك منتهي" : subscriptionActive ? "الخطة المدفوعة" : "الخطة المجانية"}
                      </span>
                      <span className="shrink-0 text-muted-foreground">
                        · {(subscriptionActive || subscriptionExpired) ? (platformSubscription.data?.customer_limit ?? 10) + " عميل" : "حتى 10 عملاء"}
                      </span>
                    </div>
                    <span className={cn(
                      "shrink-0 font-semibold",
                      subscriptionExpired ? "text-destructive" : subscriptionActive && subscriptionDaysLeft <= 5 ? "text-amber-600" : "text-primary",
                    )}>
                      {subscriptionExpired ? "جدد الآن ←" : subscriptionActive ? subscriptionDaysLeft + " يوم متبقي · التفاصيل ←" : "اشترك الآن ←"}
                    </span>
                  </div>
                  {subscriptionActive && (
                    <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-primary/80 transition-all" style={{ width: subscriptionProgress + "%" }} />
                    </div>
                  )}
                </Link>
              )}
              <OfflineNotice />
              <OfflineSecurityGate />
              <OfflineConflictReview />
              <Outlet />
            </>
          )}
        </div>
      </main>

      {/* Mobile bottom navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden no-print">
        {BOTTOM.map((n) => (
          <Link
            key={n.to}
            to={n.to}
            className={cn(
              "flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium",
              isActive(path, n.to) ? "text-foreground" : "text-muted-foreground",
            )}
          >
            <n.icon className={cn("size-5", isActive(path, n.to) && "stroke-[2.4]")} />
            {n.label}
          </Link>
        ))}
        <button
          onClick={() => setMore(true)}
          className={cn(
            "flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium",
            !BOTTOM.some((b) => isActive(path, b.to)) ? "text-foreground" : "text-muted-foreground",
          )}
        >
          <Menu className="size-5" />
          المزيد
        </button>
      </nav>

      <Sheet open={more} onOpenChange={setMore}>
        <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto rounded-t-3xl pb-[calc(env(safe-area-inset-bottom)+1rem)]">
          <SheetHeader>
            <SheetTitle className="text-start">كل الأقسام</SheetTitle>
          </SheetHeader>
          <div className="grid grid-cols-3 gap-2 px-4">
            {[...MORE_NAV, MORE_EXTRA].map((n) => (
              <Link
                key={n.to}
                to={n.to}
                onClick={() => setMore(false)}
                className={cn(
                  "flex flex-col items-center gap-2 rounded-2xl border p-3 text-center text-xs font-medium",
                  isActive(path, n.to) ? "border-primary bg-primary text-primary-foreground" : "bg-card",
                )}
              >
                <n.icon className="size-5" />
                {n.label}
              </Link>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
