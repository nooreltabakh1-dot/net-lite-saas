import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  LayoutDashboard, Store, ClipboardList, Bot, LogOut, Moon, Sun, ShieldCheck,
  LayoutGrid, Users, CalendarClock, Wallet, BookmarkPlus, CreditCard,
  Network, Search, Archive, Tags, Settings, MessageCircle, Bug, ShieldAlert, MoreHorizontal, X,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Logo } from "@/components/app/logo";
import { InstalledPullToRefresh } from "@/components/app/installed-pull-to-refresh";
import { Loading } from "@/components/app/common";
import { generateDueInvoices } from "@/lib/actions";
import { refreshData } from "@/lib/data";
import {
  activeCustomerListQuery,
  dashboardRenewalCountsQuery,
  familyLineDirectoryQuery,
  packagesQuery,
  packageSubscriberCountsQuery,
  settingsQuery,
  statsQuery,
} from "@/lib/data";
import { lockOfflineProtection, resolveOfflineCustomerScope } from "@/lib/offline-customer-cache";
import { syncOfflineCustomerMutations } from "@/lib/offline-customer-sync";
import { todayCairo } from "@/lib/rules";
import { isNetworkUnavailable, readOfflineAppState, writeOfflineAppState } from "@/lib/offline-app-state";
import { isPlatformOwner } from "@/lib/platform-access";
import { tenantContextQuery, tenantContextQueryKey, type TenantContext } from "@/lib/tenant-context";
import { renewalDaysForSlug } from "@/lib/rules";
import { LinkedAccountSwitcher } from "@/components/app/linked-account-switcher";
import { TenantPresenceHeartbeat } from "@/components/app/tenant-presence-heartbeat";
import { markAppReady } from "@/lib/app-ready";
const AccountAccessSupportForm = lazy(() =>
  import("@/components/app/account-access-support-form").then((module) => ({ default: module.AccountAccessSupportForm })),
);

// Warm the assistant chat chunk when the user shows navigation intent.
function preloadAssistantChat() {
  void import("@/components/assistant/chat");
}

// Start the destination's existing React Query requests as soon as navigation
// intent is clear. The destination page uses the same query keys, so it reuses
// this work instead of starting a second request after the route mounts.
function prefetchMerchantSection(to: string, queryClient: ReturnType<typeof useQueryClient>) {
  const queries = (() => {
    switch (to) {
      case "/dashboard":
        return [statsQuery(), dashboardRenewalCountsQuery(renewalDaysForSlug(queryClient.getQueryData<TenantContext>(tenantContextQueryKey)?.tenant_slug ?? null))];
      case "/customers":
        return [activeCustomerListQuery()];
      case "/bookings":
        return [];
      case "/renewals":
        return [];
      case "/debts":
        return [];
      case "/groups":
        return [];
      case "/archive":
        return [];
      case "/packages":
        return [packagesQuery(), packageSubscriberCountsQuery()];
      case "/search":
        // Advanced customer search is intentionally demand-driven by its filters.
        // Prefetch only the small package list; never download every customer on hover.
        return [packagesQuery()];
      case "/settings":
        return [settingsQuery()];
      default:
        return [];
    }
  })();

  for (const query of queries) {
    void queryClient.prefetchQuery(query).catch(() => {
      // Prefetch is an optimization only; the destination retains its normal
      // loading and error handling if the background request cannot complete.
    });
  }
}

const items = [
  { to: "/platform", label: "الرئيسية", icon: LayoutDashboard, ready: true },
  { to: "/assistant", label: "المساعد الذكي", icon: Bot, ready: true },
  { to: "/platform/tenants", label: "إدارة التجار", icon: Store, ready: true },
  { to: "/platform/applications", label: "طلبات الانضمام", icon: ClipboardList, ready: true },
  { to: "/platform/subscriptions", label: "طلب اشتراك", icon: CreditCard, ready: true },
  { to: "/platform/support", label: "الدعم الفني", icon: Bug, ready: true },
  { to: "/settings", label: "إعدادات المنصة", icon: Settings, ready: true },
];

// Mobile owner navigation: keep the four primary destinations in the bottom bar.
const PLATFORM_BOTTOM = [items[0]!, items[2]!, items[3]!, items[4]!];
const PLATFORM_MORE = items.filter((item) => ["/assistant", "/platform/support", "/settings"].includes(item.to));


function EtisalatHeaderBrand({ slug, tenantAware = true }: { slug?: string | null; tenantAware?: boolean } = {}) {
  const isWe = tenantAware && typeof slug === "string" && slug.startsWith("we-");
  return isWe ? (
    <div className="pointer-events-none flex items-center justify-center" aria-label="WE">
      <img src="https://www.coreations.com/media/js0jww1m/we.png" alt="شعار WE" className="h-10 w-[58px] object-contain" loading="eager" decoding="async" />
    </div>
  ) : (
    <div className="pointer-events-none flex items-center justify-center" aria-label="اتصالات">
      <img src="https://thumb.wikimedia.org/wikipedia/commons/thumb/9/9e/Etisalat_AR_Logo.svg/960px-Etisalat_AR_Logo.svg.png" alt="شعار اتصالات" className="h-9 w-[64px] object-contain" loading="eager" decoding="async" />
    </div>
  );
}

export function PlatformShell() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  // Owners may open their platform assistant and account/security settings, but never merchant workspace routes.
  const isAssistantRoute = path === "/assistant" || path.startsWith("/assistant/");
  const isPlatformRoute = path === "/platform" || path.startsWith("/platform/") || path === "/assistant" || path.startsWith("/assistant/") || path === "/settings";
  const [dark, setDark] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [profile, setProfile] = useState<{ email?: string; name?: string }>({});
  useEffect(() => {
    if (!isPlatformRoute) {
      navigate({ to: "/platform", replace: true });
      return;
    }
    setDark(document.documentElement.classList.contains("dark"));
    void supabase.auth.getUser().then(({ data }) => setProfile({
      email: data.user?.email ?? undefined,
      name: (data.user?.user_metadata?.full_name as string | undefined) ?? data.user?.email ?? undefined,
    }));
  }, [isPlatformRoute, navigate]);
  async function signOut() {
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) { toast.error("تعذر تسجيل الخروج. حاول مرة أخرى."); return; }
    // Avoid racing the root SIGNED_OUT invalidation with the protected route guard.
    window.location.replace("/auth");
  }
  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem("nl-theme", next ? "dark" : "light");
  }
  if (!isPlatformRoute) return <Loading label="جارٍ فتح لوحة إدارة المنصة..." />;
  const current = items.find((item) => item.to === path || (item.to !== "/platform" && path.startsWith(item.to + "/")));
  const ownerBottomActiveIndex = PLATFORM_BOTTOM.findIndex((item) => path === item.to || (item.to !== "/platform" && path.startsWith(item.to + "/")));
  const ownerMoreActive = PLATFORM_MORE.some((item) => path === item.to || path.startsWith(item.to + "/"));
  const ownerMobileActiveIndex = ownerBottomActiveIndex >= 0 ? ownerBottomActiveIndex : ownerMoreActive ? 4 : -1;
  const nav = <nav className="flex-1 space-y-1 overflow-y-auto p-3">
    {items.map((item) => item.ready ? (
      <Link key={item.to} to={item.to as "/platform"}
            activeOptions={{ exact: item.to === "/platform" }} onPointerEnter={() => { if (item.to === "/assistant") preloadAssistantChat(); }} onFocus={() => { if (item.to === "/assistant") preloadAssistantChat(); }} onClick={() => setMobileMenu(false)} className={cn("flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors", (path === item.to || (item.to !== "/platform" && path.startsWith(item.to + "/"))) ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground")}>
        <item.icon className="size-4" />{item.label}
      </Link>
    ) : (
      <div key={item.to} aria-disabled="true" title="سيتم تفعيل هذا القسم ضمن مراحل التطوير" className="flex cursor-not-allowed items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-muted-foreground/55">
        <item.icon className="size-4" />{item.label}<span className="ms-auto text-[10px]">قريبًا</span>
      </div>
    ))}
  </nav>;
  const platformMoreNav = <div className="nl-more-glass-grid grid grid-cols-3 gap-2 px-4">
    {PLATFORM_MORE.map((item) => (
      <Link
        key={item.to}
        to={item.to as "/platform"}
            activeOptions={{ exact: item.to === "/platform" }}
        onPointerEnter={() => { if (item.to === "/assistant") preloadAssistantChat(); }}
        onFocus={() => { if (item.to === "/assistant") preloadAssistantChat(); }}
        onClick={() => setMobileMenu(false)}
        className={cn(
          "nl-more-glass-item flex flex-col items-center gap-2 rounded-2xl border p-3 text-center text-xs font-medium",
          (path === item.to || path.startsWith(item.to + "/")) ? "nl-more-glass-item-active" : "",
        )}
      >
        <item.icon className="size-5" />
        {item.label}
      </Link>
    ))}
  </div>;
  return (
    <div className="nl-app-background min-h-dvh bg-background">
      <aside className="nl-desktop-glass-sidebar fixed inset-y-0 start-0 z-30 hidden w-72 flex-col border-e bg-sidebar lg:flex">
        <div className="flex h-16 items-center justify-between gap-2 border-b px-4"><LinkedAccountSwitcher tenantSectionsEnabled={false} /><Logo /></div>
        <div className="border-b px-5 py-4">
          <div className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="size-4 text-primary" /> لوحة الإدارة المركزية</div>
          <p className="mt-1 text-xs text-muted-foreground">مساحة مالك المنصة</p>
        </div>
        {nav}
        <div className="border-t p-3">
          <div className="mb-3 flex items-center gap-2 px-2">
            <span className="flex size-9 items-center justify-center rounded-full bg-primary/10 text-primary"><ShieldCheck className="size-4" /></span>
            <div className="min-w-0"><p className="truncate text-xs font-semibold">{profile.name ?? "مالك المنصة"}</p><p className="truncate text-[10px] text-muted-foreground">{profile.email ?? "حساب المالك"}</p></div>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="icon" onClick={toggleTheme} aria-label="الوضع الليلي">{dark ? <Sun /> : <Moon />}</Button>
            <Button variant="outline" className="flex-1" onClick={signOut}><LogOut className="ms-2 size-4" /> تسجيل الخروج</Button>
          </div>
        </div>
      </aside>
      <header className="sticky top-2 z-20 mx-3 mt-2 grid h-[4.35rem] grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1 rounded-[1.75rem] border border-white/35 bg-background/52 px-2 shadow-[0_8px_26px_rgba(0,0,0,0.08),inset_0_1px_1px_rgba(255,255,255,0.4)] backdrop-blur-2xl lg:hidden no-print nl-mobile-top-header dark:border-white/10 dark:bg-background/42">
        <div className="relative z-10 flex min-w-0 items-center justify-self-start gap-1"><LinkedAccountSwitcher tenantSectionsEnabled={false} /><span className="shrink-0 text-base font-bold tracking-tight" dir="ltr">Net Lite</span></div>
        <EtisalatHeaderBrand tenantAware={false} />
        <div className="relative z-10 flex shrink-0 items-center justify-self-end gap-0">
          <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label="تغيير المظهر">{dark ? <Sun /> : <Moon />}</Button>
          
        </div>
      </header>
      <Sheet open={mobileMenu} onOpenChange={setMobileMenu}>
        <SheetContent side="bottom" className="nl-more-glass-sheet max-h-[70dvh] overflow-y-auto rounded-t-[2rem] pb-[calc(env(safe-area-inset-bottom)+0.9rem)]">
          {platformMoreNav}
        </SheetContent>
      </Sheet>
      <main className={cn("pb-28 lg:ms-72 lg:pb-8", isAssistantRoute && "pb-0 lg:pb-0")}>
        <div className={isAssistantRoute ? "nl-assistant-screen h-[calc(100svh-3.5rem)] max-w-none overflow-hidden px-0 py-0 md:px-0 md:py-0 lg:h-dvh" : "mx-auto max-w-7xl px-4 py-5 md:px-6 md:py-8"}>
          <OfflineNotice />
          <Outlet />
        </div>
      </main>
      {!isAssistantRoute && <nav className="nl-mobile-bottom-nav fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+1.1rem)] z-30 grid grid-cols-5 overflow-hidden rounded-full border border-white/30 bg-background/45 px-1 pb-1 pt-1 shadow-[0_8px_30px_rgba(0,0,0,0.10),inset_0_1px_1px_rgba(255,255,255,0.42)] backdrop-blur-2xl lg:hidden no-print dark:border-white/8 dark:bg-background/38">
        {ownerMobileActiveIndex >= 0 && <span aria-hidden="true" className="pointer-events-none absolute inset-y-1.5 z-0 w-1/5 rounded-full border border-white/50 bg-gradient-to-br from-white/55 via-primary/10 to-primary/20 shadow-[inset_0_1px_1px_rgba(255,255,255,0.8),0_2px_12px_rgba(80,120,180,0.12)] backdrop-blur-xl transition-[right,opacity,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none dark:border-white/10 dark:from-white/10 dark:via-primary/15 dark:to-primary/20" style={{ right: `${ownerMobileActiveIndex * 20}%` }} />}
        {PLATFORM_BOTTOM.map((item) => (
          <Link
            key={item.to}
            to={item.to as "/platform"}
            activeOptions={{ exact: item.to === "/platform" }}
            className={cn(
              "relative z-10 flex min-w-0 flex-col items-center justify-center gap-1 px-1 py-2.5 text-[11px] font-medium leading-none whitespace-nowrap transition-colors duration-300 motion-reduce:transition-none",
              (path === item.to || (item.to !== "/platform" && path.startsWith(item.to + "/"))) ? "text-foreground" : "text-muted-foreground",
            )}
          >
            <item.icon className={cn("size-5 shrink-0", (path === item.to || (item.to !== "/platform" && path.startsWith(item.to + "/"))) && "stroke-[2.4]")} />
            <span className="max-w-full truncate leading-none">{item.label}</span>
          </Link>
        ))}
        <button
          onClick={() => setMobileMenu(true)}
          className={cn(
            "relative z-10 flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium transition-colors duration-300 motion-reduce:transition-none",
            ownerMoreActive ? "text-foreground" : "text-muted-foreground",
          )}
        >
          <MoreHorizontal className="size-5" />
          المزيد
        </button>
      </nav>}
    </div>
  );
}
export function AppShell({ initialOwner }: { initialOwner: { userId: string; isOwner: boolean } }) {
  const qc = useQueryClient();
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const previousAuthUserId = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      const nextUserId = session?.user.id ?? null;
      // Never carry one account's cached tenant data into another account's session.
      if (previousAuthUserId.current !== undefined && previousAuthUserId.current !== nextUserId) {
        // Drop in-memory offline encryption keys whenever the authenticated account changes or signs out.
        lockOfflineProtection();
        qc.clear();
      }
      previousAuthUserId.current = nextUserId;
      setAuthUserId(nextUserId);
      setAuthReady(true);
    });
    return () => subscription.unsubscribe();
  }, [qc]);

  const owner = useQuery({
    queryKey: ["is-platform-owner", authUserId],
    enabled: authReady,
    initialData: initialOwner.userId === authUserId ? initialOwner.isOwner : undefined,
    queryFn: async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData.session?.user.id;
      if (userId !== authUserId) return false;
      if (!userId) return false;
      try {
        const isOwner = await isPlatformOwner();
        writeOfflineAppState(userId, { isPlatformOwner: isOwner });
        return isOwner;
      } catch (error) {
        const cached = readOfflineAppState(userId);
        if (cached?.isPlatformOwner !== undefined && ((typeof navigator !== "undefined" && !navigator.onLine) || isNetworkUnavailable(error))) return cached.isPlatformOwner;
        throw error;
      }
    },
    networkMode: "always",
    staleTime: 30_000,
    refetchOnReconnect: true,
  });
  useEffect(() => {
    if (authReady && authUserId === initialOwner.userId) {
      writeOfflineAppState(authUserId, { isPlatformOwner: initialOwner.isOwner });
    }
  }, [authReady, authUserId, initialOwner.userId, initialOwner.isOwner]);

  useEffect(() => {
    // Platform owners can enter after the role check. Merchants keep the
    // startup overlay until their account status and deletion checks finish.
    if (authReady && !owner.isLoading && owner.data !== false) {
      markAppReady();
    }
  }, [authReady, owner.isLoading, owner.data]);

  if (!authReady || owner.isLoading) return <Loading />;
  if (owner.error) return <div className="p-6 text-center text-sm text-destructive">تعذر التحقق من صلاحيات الحساب. حدّث الصفحة أو سجّل الدخول مرة أخرى.</div>;
  return <><InstalledPullToRefresh />{owner.data ? <PlatformShell /> : <TenantAppShell />}</>;
}

type NavItem = { to: string; label: string; icon: typeof Users };

const NAV: NavItem[] = [
  { to: "/dashboard", label: "الرئيسية", icon: LayoutGrid },
  { to: "/customers", label: "العملاء", icon: Users },
  { to: "/bookings", label: "الحجوزات والتفعيل", icon: BookmarkPlus },
  { to: "/renewals", label: "التجديدات", icon: CalendarClock },
  { to: "/debts", label: "المديونيات", icon: Wallet },
  { to: "/groups", label: "خطوط العائله", icon: Network },
  { to: "/search", label: "البحث المتقدم", icon: Search },
  { to: "/archive", label: "الأرشيف", icon: Archive },
  { to: "/packages", label: "الباقات والأسعار", icon: Tags },
  { to: "/settings", label: "الإعدادات", icon: Settings },
  { to: "/subscription", label: "اشتراك المنصة", icon: CreditCard },
  { to: "/assistant", label: "المساعد الذكي", icon: MessageCircle },
];

const DESKTOP_NAV: NavItem[] = [
  { to: "/dashboard", label: "الرئيسية", icon: LayoutGrid },
  { to: "/assistant", label: "المساعد الذكي", icon: MessageCircle },
  { to: "/customers", label: "العملاء", icon: Users },
  { to: "/groups", label: "خطوط العائله", icon: Network },
  { to: "/bookings", label: "الحجوزات والتفعيل", icon: BookmarkPlus },
  { to: "/renewals", label: "التجديدات", icon: CalendarClock },
  { to: "/debts", label: "المديونيات", icon: Wallet },
  { to: "/archive", label: "الأرشيف", icon: Archive },
  { to: "/packages", label: "الباقات والأسعار", icon: Tags },
  { to: "/search", label: "البحث المتقدم", icon: Search },
  { to: "/subscription", label: "اشتراك المنصة", icon: CreditCard },
  { to: "/report-issue", label: "الإبلاغ عن مشكلة", icon: Bug },
  { to: "/settings", label: "الإعدادات", icon: Settings },
];

const BOTTOM: NavItem[] = [NAV[0]!, NAV[1]!, NAV[4]!, NAV[5]!];
const MORE_NAV = NAV.filter((item) => item.to !== "/subscriptions" && item.to !== "/search" && item.to !== "/settings" && item.to !== "/subscription" && !BOTTOM.some((bottomItem) => bottomItem.to === item.to));
const MORE_EXTRA = { to: "/report-issue", label: "الإبلاغ عن مشكلة", icon: Bug };

function isActive(path: string, to: string) {
  if (path === to) return true;
  // Landing pages own no subpages: keep them exact so /platform/tenants does
  // not light up the home item as well, and /dashboard/x does not light up the
  // merchant home item.
  if (to === "/platform" || to === "/dashboard") return false;
  return path.startsWith(to + "/");
}

function OfflineNotice() {
  const qc = useQueryClient();
  const [online, setOnline] = useState(
    () => typeof navigator === "undefined" || navigator.onLine,
  );

  useEffect(() => {
    const handleOffline = () => setOnline(false);
    const handleOnline = () => {
      setOnline(true);
      void qc.invalidateQueries();
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, [qc]);

  if (online) return null;

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="fixed inset-0 z-[100] grid min-h-dvh place-items-center bg-white px-6 text-center text-neutral-900"
      dir="rtl"
    >
      <main className="w-full max-w-md">
        <h1 className="mb-3 text-3xl font-bold">نت لايت</h1>
        <p className="text-base leading-8">
          أنت غير متصل بالإنترنت، حاول الاتصال وأعد المحاولة.
        </p>
      </main>
    </div>
  );
}

function TenantAppShell() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const isAssistantScreen = isActive(path, "/assistant");
  // The subscription screens already state the plan, the limit and the end
  // date, so the amber strip that repeats them is hidden there.
  const isSubscriptionScreen = path === "/subscription" || path.startsWith("/subscription/");
  const tenantBottomActiveIndex = BOTTOM.findIndex((item) => isActive(path, item.to));
  const tenantMobileActiveIndex = tenantBottomActiveIndex >= 0 ? tenantBottomActiveIndex : 4;
  const [more, setMore] = useState(false);
  // Keep the banner dismissal only in component state: it survives route navigation
  // but resets naturally on a full page reload or a fresh login session.
  const [dark, setDark] = useState(false);
  const [subscriptionBannerVisible, setSubscriptionBannerVisible] = useState(true);
  const [shellReady, setShellReady] = useState(false);
  const navigate = useNavigate();
  const qc = useQueryClient();

  useEffect(() => {
    if (shellReady) return;

    const primaryQueryKey: readonly unknown[] | null = (() => {
      if (isActive(path, "/customers")) return ["customers", "active-list"];
      if (isActive(path, "/bookings")) return ["customers", "booking-list"];
      if (isActive(path, "/packages")) return ["packages"];
      if (isActive(path, "/dashboard")) return ["stats"];
      if (isActive(path, "/renewals")) return ["customers", "renewals-list"];
      if (isActive(path, "/debts")) return ["invoices", "debts-page"];
      if (isActive(path, "/groups")) return ["groups"];
      if (isActive(path, "/archive")) return ["customers", "archived-list"];
      if (isActive(path, "/search")) return ["packages"];
      if (isActive(path, "/settings")) return ["settings"];
      return null;
    })();
    const queryKey = primaryQueryKey ?? ["tenant-context"];

    const hasSettled = () => qc.getQueryCache().findAll({ queryKey }).some(
      (query) => query.state.status === "success" || query.state.status === "error",
    );
    const release = () => setShellReady(true);

    if (!navigator.onLine || hasSettled()) {
      release();
      return;
    }

    const fallbackTimerId = window.setTimeout(release, 4_000);
    const onOffline = () => release();
    window.addEventListener("offline", onOffline);

    const unsubscribe = qc.getQueryCache().subscribe(() => {
      if (hasSettled()) release();
    });

    return () => {
      window.clearTimeout(fallbackTimerId);
      window.removeEventListener("offline", onOffline);
      unsubscribe();
    };
  }, [path, qc, shellReady]);
  const prefetchSection = (to: string) => {
    if (to === "/assistant") preloadAssistantChat();
    prefetchMerchantSection(to, qc);
  };
  const tenantContext = useQuery({
    ...tenantContextQuery(),
    refetchInterval: (query) => {
      const context = query.state.data;
      const deletion = context?.current_user_tenant_deletion_status;
      if (deletion === "storage_pending" || deletion === "auth_pending") return 3_000;
      // Preserve the previous 30-second suspension/status recheck for
      // accounts that are no longer tenant admins.
      if (context?.is_tenant_admin === false && context.current_tenant_id) return 30_000;
      return false;
    },
    refetchOnReconnect: true,
    refetchOnWindowFocus: true,
  });
  const prefetchedTenantId = useRef<string | null>(null);
  useEffect(() => {
    const tenantId = tenantContext.data?.current_tenant_id;
    if (!tenantId || prefetchedTenantId.current === tenantId) return;
    prefetchedTenantId.current = tenantId;
    for (const query of [packagesQuery(), familyLineDirectoryQuery()]) {
      void qc.prefetchQuery(query).catch(() => {
        // Shell prefetch is opportunistic; section queries retain normal error handling.
      });
    }
  }, [tenantContext.data?.current_tenant_id, qc]);

  const owner = {
    data: tenantContext.data?.is_tenant_admin,
    isLoading: tenantContext.isLoading,
    isError: tenantContext.isError,
    error: tenantContext.error,
  };
  const tenantStatus = {
    data: tenantContext.data?.current_user_tenant_status,
    isLoading: tenantContext.isLoading,
    isError: tenantContext.isError,
    refetch: tenantContext.refetch,
  };
  const deletionStatus = {
    data: tenantContext.data?.current_user_tenant_deletion_status,
    isLoading: tenantContext.isLoading,
    isError: tenantContext.isError,
    refetch: tenantContext.refetch,
  };
  const suspensionReason = {
    data: tenantContext.data?.current_user_tenant_suspension_reason,
  };
  const platformSubscription = useQuery({
    queryKey: ["merchant-platform-subscription-shell"],
    enabled: shellReady && !!tenantContext.data?.current_tenant_id,
    queryFn: async () => {
      const tenantId = tenantContext.data?.current_tenant_id;
      if (!tenantId) return null;
      const { data, error } = await (supabase as any).from("platform_subscriptions").select("status,customer_limit,starts_at,ends_at,trial_started_at,trial_ends_at").eq("tenant_id", tenantId).maybeSingle();
      if (error) throw error;
      return data;
    },
    staleTime: 60_000,
  });
  const platformBillingSettings = useQuery({
    queryKey: ["platform-billing-settings-shell"],
    enabled: shellReady,
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("platform_billing_settings")
        .select("free_mode,discount_percent,discount_audience,discount_started_at").eq("id", true).single();
      if (error) throw error;
      return data as { free_mode: boolean; discount_percent: number; discount_audience: "none" | "all" | "new" | "existing"; discount_started_at: string | null };
    },
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });
  const merchantBillingCreatedAt = useQuery({
    queryKey: ["merchant-billing-created-at-shell"],
    enabled: owner.data === false && !!tenantContext.data?.current_tenant_id
      && Number(platformBillingSettings.data?.discount_percent ?? 0) > 0
      && (platformBillingSettings.data?.discount_audience === "new" || platformBillingSettings.data?.discount_audience === "existing"),
    queryFn: async () => {
      const tenantId = tenantContext.data?.current_tenant_id;
      if (!tenantId) return null;
      const { data, error } = await (supabase as any).from("tenants")
        .select("created_at").eq("id", tenantId).single();
      if (error) throw error;
      return data?.created_at as string | null;
    },
    staleTime: 5 * 60_000,
  });
  const [deletionBusy, setDeletionBusy] = useState(false);
  const [deletionMessage, setDeletionMessage] = useState("");
  const [showAccessSupport, setShowAccessSupport] = useState(false);

  useEffect(() => {
    // Keep the startup screen visible until merchant access checks settle;
    // errors also settle into an explicit blocked/retry UI below.
    if (!tenantStatus.isLoading && !deletionStatus.isLoading) {
      markAppReady();
    }
  }, [tenantStatus.isLoading, deletionStatus.isLoading]);




  useEffect(() => {
    if (deletionStatus.data) {
      try { localStorage.setItem("nl-account-deleted", deletionStatus.data); } catch { /* Storage may be unavailable. */ }
    }
  }, [deletionStatus.data]);

  const subscriptionEndMs = platformSubscription.data?.ends_at ? new Date(platformSubscription.data.ends_at).getTime() : 0;
  const subscriptionStartMs = platformSubscription.data?.starts_at ? new Date(platformSubscription.data.starts_at).getTime() : 0;
  const globalFreeMode = platformBillingSettings.data?.free_mode === true;
  const configuredSubscriptionDiscount = Number(platformBillingSettings.data?.discount_percent ?? 0);
  const discountAudience = platformBillingSettings.data?.discount_audience ?? "none";
  const merchantIsNewForDiscount = !!merchantBillingCreatedAt.data
    && !!platformBillingSettings.data?.discount_started_at
    && new Date(merchantBillingCreatedAt.data).getTime() >= new Date(platformBillingSettings.data.discount_started_at).getTime();
  const audienceNeedsCreationDate = discountAudience === "new" || discountAudience === "existing";
  const merchantDiscountApplies = !globalFreeMode && configuredSubscriptionDiscount > 0 && (
    discountAudience === "all"
    || (audienceNeedsCreationDate && merchantBillingCreatedAt.isSuccess && (
      (discountAudience === "new" && merchantIsNewForDiscount)
      || (discountAudience === "existing" && !merchantIsNewForDiscount)
    ))
  );
  const subscriptionExpired = !globalFreeMode && (platformSubscription.data?.status === "expired" ||
    (platformSubscription.data?.status === "active" && !!subscriptionEndMs && subscriptionEndMs <= Date.now()));
  const subscriptionGraceDaysLeft = subscriptionExpired && subscriptionEndMs
    ? Math.max(0, Math.ceil((subscriptionEndMs + 30 * 86400000 - Date.now()) / 86400000))
    : 0;
  const subscriptionActive = platformSubscription.data?.status === "active" && !!subscriptionEndMs && !subscriptionExpired;
  const trialEndMs = platformSubscription.data?.trial_ends_at ? new Date(platformSubscription.data.trial_ends_at).getTime() : 0;
  const subscriptionTrialActive = platformSubscription.data?.status === "free" && !!trialEndMs && trialEndMs > Date.now();
  const subscriptionTrialDaysLeft = subscriptionTrialActive ? Math.max(0, Math.ceil((trialEndMs - Date.now()) / 86400000)) : 0;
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
      if (tenantStatus.isLoading || deletionStatus.isLoading || tenantStatus.isError || deletionStatus.isError) return;
      if (tenantStatus.data === "suspended" || deletionStatus.data) return;
      running = true;
      try {
        const scope = await resolveOfflineCustomerScope();
        if (!scope || disposed) return;
        const result = await syncOfflineCustomerMutations(scope);
        if (disposed) return;
        if (result.synced > 0) {
          await Promise.all([
            qc.invalidateQueries({ queryKey: ["customers"] }),
            qc.invalidateQueries({ queryKey: ["invoices"] }),
            qc.invalidateQueries({ queryKey: ["stats"] }),
          ]);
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
  }, [qc, tenantStatus.data, tenantStatus.isLoading, tenantStatus.isError, deletionStatus.data, deletionStatus.isLoading, deletionStatus.isError]);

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

  async function resumeAccountDeletion() {
    setDeletionBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke("delete-tenant-account", {
        body: { confirmation: "DELETE" },
      });
      if (error) throw error;
      if (data?.pending) {
        const message = typeof data.message === "string" ? data.message : "عملية الحذف ما زالت مستمرة.";
        setDeletionMessage(message);
        toast.info(message);
        await deletionStatus.refetch();
        return;
      }
      if (data?.success !== true) throw new Error(data?.error ?? "لم يؤكد الخادم اكتمال الحذف.");
      try { localStorage.setItem("nl-account-deleted", "completed"); } catch { /* Storage may be unavailable. */ }
      toast.success("تم حذف الحساب وبيانات النشاط نهائيًا");
      await signOut();
    } catch (error) {
      const message = error instanceof Error ? error.message : "تعذر متابعة حذف الحساب.";
      setDeletionMessage("تعذر إكمال الخطوة الحالية. حالة الحذف محفوظة؛ حاول المتابعة مرة أخرى.");
      toast.error(message);
    } finally {
      setDeletionBusy(false);
    }
  }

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

  if (owner.data === false && (tenantStatus.isLoading || deletionStatus.isLoading)) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-white px-4 text-slate-700" dir="rtl">
        <div className="text-center">
          <Logo size="lg" />
          <p className="mt-5 text-sm">جارٍ التحقق من حالة الحساب...</p>
        </div>
      </div>
    );
  }

  const deletionStage = deletionStatus.data;
  const accountIsDeleting = deletionStage === "storage_pending" || deletionStage === "auth_pending";
  const accountIsDeleted = deletionStage === "completed";
  if (owner.data === false && (accountIsDeleting || accountIsDeleted)) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-white px-4 py-8 text-slate-900" dir="rtl">
        <div className="w-full max-w-lg">
          <div className="mb-5 flex justify-center"><Logo size="lg" /></div>
          <div className="rounded-3xl border border-slate-200 bg-white p-5 text-center shadow-sm sm:p-7">
            <ShieldAlert className="mx-auto mb-3 size-10 text-destructive" />
            <h1 className="text-xl font-bold">{accountIsDeleted ? "تم حذف حسابك نهائيًا" : "الحذف النهائي للحساب قيد التنفيذ"}</h1>
            <p className="mt-2 text-sm leading-7 text-slate-600">
              {accountIsDeleted
                ? "تم حذف حساب النشاط وبياناته نهائيًا بناءً على طلب الحذف. لو عندك استفسار أو محتاج مراجعة، تقدر تبعت رسالة لإدارة المنصة من هنا."
                : "تم إيقاف مساحة النشاط أثناء تنفيذ الحذف النهائي. تقدر تتابع العملية أو تتواصل مع إدارة المنصة لو محتاج مساعدة."}
            </p>
            {showAccessSupport ? (
              <>
                <Suspense fallback={<p className="mt-3 text-sm text-muted-foreground">جارٍ تحميل نموذج الدعم...</p>}>
                  <AccountAccessSupportForm accountStatus="deleted" onBack={() => setShowAccessSupport(false)} />
                </Suspense>
              </>
            ) : (
              <>
                {deletionMessage && <p className="mt-3 text-sm text-slate-600">{deletionMessage}</p>}
                {accountIsDeleting && (
                  <Button className="mt-3 w-full" variant="destructive" disabled={deletionBusy} onClick={() => void resumeAccountDeletion()}>
                    {deletionBusy ? "جارٍ استكمال الحذف..." : "متابعة حذف الحساب"}
                  </Button>
                )}
                <Button className="mt-3 w-full" onClick={() => setShowAccessSupport(true)}>الدعم الفني</Button>
                <Button className="mt-2 w-full" variant="outline" onClick={signOut}>تسجيل الخروج</Button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }
  if (owner.data === false && tenantStatus.data === "suspended") {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-white px-4 py-8 text-slate-900" dir="rtl">
        <div className="w-full max-w-lg">
          <div className="mb-5 flex items-center justify-between gap-3">
            <LinkedAccountSwitcher />
            <Logo size="lg" />
          </div>
          <div className="rounded-3xl border border-slate-200 bg-white p-5 text-center shadow-sm sm:p-7">
            <ShieldAlert className="mx-auto mb-3 size-10 text-destructive" />
            <h1 className="text-xl font-bold">حسابك موقوف</h1>
            {showAccessSupport ? (
              <Suspense fallback={<p className="mt-3 text-sm text-muted-foreground">جارٍ تحميل نموذج الدعم...</p>}>
                <AccountAccessSupportForm accountStatus="suspended" onBack={() => setShowAccessSupport(false)} />
              </Suspense>
            ) : (
              <>
                <p className="mt-2 text-sm leading-7 text-slate-600">تم إيقاف حسابك من قبل الإدارة.</p>
                {suspensionReason.data && <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-right text-sm leading-6 text-red-900"><p className="font-semibold">سبب الإيقاف:</p><p className="mt-1 whitespace-pre-wrap">{suspensionReason.data}</p></div>}
                <Button className="mt-5 w-full" onClick={() => setShowAccessSupport(true)}>الدعم الفني</Button>
                <Button className="mt-2 w-full" variant="outline" onClick={signOut}>تسجيل الخروج</Button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }
  if (owner.data === false && (tenantStatus.isError || deletionStatus.isError)) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-white px-4 py-8 text-slate-900" dir="rtl">
        <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <ShieldAlert className="mx-auto mb-3 size-9 text-destructive" />
          <h1 className="text-lg font-bold">تعذر التحقق من حالة الحساب</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">تم إيقاف فتح لوحة النشاط مؤقتًا لحين التأكد من حالة الحساب. افحص اتصال الإنترنت ثم أعد المحاولة.</p>
          <Button className="mt-4 w-full" onClick={() => { void tenantStatus.refetch(); void deletionStatus.refetch(); }}>إعادة المحاولة</Button>
          <Button className="mt-2 w-full" variant="outline" onClick={signOut}>تسجيل الخروج</Button>
        </div>
      </div>
    );
  }

  const isWeSection = String(tenantContext.data?.tenant_slug ?? "").startsWith("we-");

  return (
    <div className={cn("nl-app-background min-h-dvh bg-background", isWeSection && "nl-brand-we")}>
      {shellReady && <TenantPresenceHeartbeat />}
      {/* Desktop sidebar */}
      <aside className="nl-desktop-glass-sidebar fixed inset-y-0 start-0 z-30 hidden w-64 flex-col border-e bg-sidebar lg:flex no-print">
        <div className="flex h-16 items-center justify-between gap-2 border-b px-4">
          <LinkedAccountSwitcher />
          <EtisalatHeaderBrand slug={tenantContext.data?.tenant_slug ?? null} />
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto p-3">
          {DESKTOP_NAV.filter((n) => !(globalFreeMode && n.to === "/subscription")).map((n) => (
            <Link
              key={n.to}
              to={n.to}
              onPointerEnter={() => prefetchSection(n.to)}
              onFocus={() => prefetchSection(n.to)}
              onPointerDown={(event) => {
                prefetchSection(n.to);
                if (event.isPrimary && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
                  event.preventDefault();
                  void navigate({ to: n.to as never });
                }
              }}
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
      <header className="sticky top-2 z-20 mx-3 mt-2 grid h-[4.35rem] grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1 rounded-[1.75rem] border border-white/35 bg-background/52 px-2 shadow-[0_8px_26px_rgba(0,0,0,0.08),inset_0_1px_1px_rgba(255,255,255,0.4)] backdrop-blur-2xl lg:hidden no-print nl-mobile-top-header dark:border-white/10 dark:bg-background/42">
        <div className="relative z-10 flex min-w-0 items-center gap-1">
          <LinkedAccountSwitcher />
          <Link to="/dashboard" className="shrink-0 text-base font-bold tracking-tight" dir="ltr">Net Lite</Link>
          
        </div>
        <EtisalatHeaderBrand slug={tenantContext.data?.tenant_slug ?? null} />
        <div className="relative z-10 flex shrink-0 items-center justify-self-end gap-0">
          <Button variant="ghost" size="icon" asChild aria-label="البحث"><Link to="/search" onPointerDown={() => prefetchSection("/search")}><Search /></Link></Button>
          <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label="الوضع الليلي">{dark ? <Sun /> : <Moon />}</Button>
          <Button variant="ghost" size="icon" asChild aria-label="الإعدادات"><Link to="/settings" onPointerDown={() => prefetchSection("/settings")}><Settings /></Link></Button>
        </div>
      </header>

      <main className={cn("pb-28 lg:ms-64 lg:pb-10", isAssistantScreen && "pb-0 lg:pb-0")}>
        <div className={cn("mx-auto max-w-5xl px-4 py-5 md:px-6 md:py-8", isAssistantScreen && "nl-assistant-screen h-[calc(100svh-3.5rem)] max-w-none overflow-hidden px-0 py-0 md:px-0 md:py-0 lg:h-dvh")}>
          {owner.isLoading || (owner.data === false && (tenantStatus.isLoading || deletionStatus.isLoading)) ? (
            <Loading />
          ) : owner.data === false && deletionStatus.isError ? (
            <div className="mx-auto mt-10 max-w-md space-y-3 rounded-2xl border bg-card p-6 text-center">
              <ShieldAlert className="mx-auto size-9 text-destructive" />
              <h1 className="text-lg font-bold">تعذر التحقق من حالة الحساب</h1>
              <p className="text-sm leading-6 text-muted-foreground">لم نتمكن من التحقق مما إذا كانت هناك عملية حذف تحتاج إلى استكمال. أعد المحاولة قبل استخدام لوحة النشاط.</p>
              <Button className="w-full" onClick={() => void deletionStatus.refetch()}>إعادة المحاولة</Button>
              <Button className="w-full" variant="outline" onClick={signOut}>تسجيل الخروج</Button>
            </div>
          ) : owner.data === false && (deletionStatus.data === "storage_pending" || deletionStatus.data === "auth_pending") ? (
            <div className="mx-auto mt-10 max-w-md space-y-4 rounded-2xl border bg-card p-6 text-center">
              <ShieldAlert className="mx-auto size-9 text-destructive" />
              <h1 className="text-lg font-bold">حذف النشاط قيد التنفيذ</h1>
              <p className="text-sm leading-6 text-muted-foreground">
                تم إيقاف مساحة النشاط مؤقتًا لحماية بياناتها أثناء الحذف. حالة العملية محفوظة، ويمكنك استكمالها دون إعادة الخطوات التي اكتملت.
              </p>
              {deletionMessage && <p className="text-sm text-muted-foreground">{deletionMessage}</p>}
              <Button className="w-full" variant="destructive" onClick={resumeAccountDeletion} disabled={deletionBusy}>
                {deletionBusy ? "جارٍ استكمال الحذف..." : "متابعة حذف الحساب"}
              </Button>
              <Button className="w-full" variant="outline" onClick={signOut} disabled={deletionBusy}>
                تسجيل الخروج
              </Button>
            </div>
          ) : owner.data === false && tenantStatus.data === "suspended" ? (
            <div className="mx-auto mt-10 max-w-md rounded-2xl border bg-card p-6 text-center">
              <ShieldAlert className="mx-auto mb-3 size-9 text-destructive" />
              <h1 className="text-lg font-bold">تم إيقاف حسابك من قِبل إدارة المنصة</h1>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                تم إيقاف نشاطك مؤقتًا، ولذلك لن تتمكن من استخدام لوحة التحكم حاليًا. يُرجى التواصل مع إدارة المنصة للاستفسار.
              </p>
              {suspensionReason.data && <div className="mt-3 rounded-xl border border-destructive/20 bg-destructive/5 p-3 text-right text-sm leading-6"><p className="font-semibold">سبب الإيقاف:</p><p className="mt-1 whitespace-pre-wrap">{suspensionReason.data}</p></div>}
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
              {subscriptionBannerVisible && !globalFreeMode && !isAssistantScreen && !isSubscriptionScreen && !platformSubscription.isLoading && !platformSubscription.error && (
                <div className={cn(
                  "nl-subscription-banner mb-3 flex items-center gap-1 rounded-lg border border-amber-400/55 bg-gradient-to-r from-amber-100/85 via-yellow-50/80 to-amber-100/85 px-2 py-1 shadow-[0_4px_14px_rgba(180,130,20,0.12),inset_0_1px_0_rgba(255,255,255,0.65)] backdrop-blur-xl dark:border-amber-300/25 dark:from-amber-500/15 dark:via-yellow-400/10 dark:to-amber-500/15",
                )}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-7 shrink-0 rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
                    aria-label="إخفاء شريط الاشتراك حتى إعادة تحميل الموقع"
                    title="إخفاء الشريط"
                    onClick={() => setSubscriptionBannerVisible(false)}
                  >
                    <X className="size-4" />
                  </Button>
                  <Link
                    to="/subscription"
                    aria-label="فتح تفاصيل اشتراك المنصة وتجديده أو زيادة عدد العملاء"
                    className="min-w-0 flex-1 rounded-md px-1 py-0 transition-colors hover:bg-accent/50"
                  >
                    {merchantDiscountApplies && (
                      <div className="mb-1 flex justify-start">
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/10 px-2 py-0.5 text-[10px] font-extrabold text-rose-700 dark:text-rose-300">
                          خصم {configuredSubscriptionDiscount}% على الاشتراك
                        </span>
                      </div>
                    )}
                    <div className="flex min-w-0 items-center justify-between gap-2 text-xs">
                      <div className="flex min-w-0 items-center gap-2">
                        <CreditCard className={cn("size-3.5 shrink-0", subscriptionExpired ? "text-destructive" : "text-amber-700 dark:text-amber-300")} />
                        <span className="truncate font-semibold">
                          {globalFreeMode ? "اشتراك مجاني حاليًا" : subscriptionExpired ? "الاشتراك منتهي" : subscriptionActive ? "الخطة المدفوعة" : subscriptionTrialActive ? "التجربة المجانية" : "الخطة المجانية"}
                        </span>
                        <span className="shrink-0 text-muted-foreground">
                          · {globalFreeMode ? "بدون حد أقصى للعملاء" : subscriptionTrialActive ? "حتى 10 عملاء" : (subscriptionActive || subscriptionExpired) ? (platformSubscription.data?.customer_limit ?? 10) + " عميل" : "حتى 10 عملاء"}
                        </span>
                      </div>
                      <span className={cn(
                        "shrink-0 font-semibold",
                        subscriptionExpired ? "text-destructive" : "text-amber-800 dark:text-amber-300",
                      )}>
                        {globalFreeMode ? "كل المميزات مفتوحة ←" : subscriptionExpired ? (subscriptionGraceDaysLeft > 0 ? `متبقي ${subscriptionGraceDaysLeft} يوم للتجديد ←` : "جارٍ الرجوع للخطة المجانية") : subscriptionActive ? subscriptionDaysLeft + " يوم متبقي · التفاصيل ←" : subscriptionTrialActive ? `متبقي ${subscriptionTrialDaysLeft} يوم في التجربة ←` : "اشترك الآن ←"}
                      </span>
                    </div>
                    {!globalFreeMode && subscriptionActive && (
                      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-400 transition-all" style={{ width: subscriptionProgress + "%" }} />
                      </div>
                    )}
                    {!globalFreeMode && subscriptionExpired && (
                      <p className="mt-1 text-[11px] text-destructive">
                        {subscriptionGraceDaysLeft > 0
                          ? "بياناتك محفوظة بالكامل خلال مهلة التجديد، ولن يتم تقليل العملاء قبل انتهائها."
                          : "انتهت مهلة الاحتفاظ؛ جارٍ تحويل الحساب للخطة المجانية."}
                      </p>
                    )}
                  </Link>
                </div>
              )}
              <OfflineNotice />
              <Outlet />
            </>
          )}
        </div>
      </main>

      {/* Mobile bottom navigation */}
      {!isAssistantScreen && <nav className="nl-mobile-bottom-nav fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+1.1rem)] z-30 grid grid-cols-5 overflow-hidden rounded-full border border-white/30 bg-background/45 px-1 pb-1 pt-1 shadow-[0_8px_30px_rgba(0,0,0,0.10),inset_0_1px_1px_rgba(255,255,255,0.42)] backdrop-blur-2xl lg:hidden no-print dark:border-white/8 dark:bg-background/38">
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-1.5 z-0 w-1/5 rounded-full border border-white/50 bg-gradient-to-br from-white/55 via-primary/10 to-primary/20 shadow-[inset_0_1px_1px_rgba(255,255,255,0.8),0_2px_12px_rgba(80,120,180,0.12)] backdrop-blur-xl transition-[right,opacity,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none dark:border-white/10 dark:from-white/10 dark:via-primary/15 dark:to-primary/20" style={{ right: `${tenantMobileActiveIndex * 20}%` }} />
        {BOTTOM.map((n) => (
          <Link
            key={n.to}
            to={n.to}
            onPointerEnter={() => prefetchSection(n.to)}
            onFocus={() => prefetchSection(n.to)}
            onPointerDown={(event) => {
              prefetchSection(n.to);
              if (event.isPrimary && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
                event.preventDefault();
                void navigate({ to: n.to as never });
              }
            }}
            className={cn(
              "relative z-10 flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium transition-colors duration-300 motion-reduce:transition-none",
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
            "relative z-10 flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium transition-colors duration-300 motion-reduce:transition-none",
            !BOTTOM.some((b) => isActive(path, b.to)) ? "text-foreground" : "text-muted-foreground",
          )}
        >
          <MoreHorizontal className="size-5" />
          المزيد
        </button>
      </nav>}

      <Sheet open={more} onOpenChange={setMore}>
        <SheetContent side="bottom" className="nl-more-glass-sheet max-h-[70dvh] overflow-y-auto rounded-t-[2rem] pb-[calc(env(safe-area-inset-bottom)+0.9rem)]">
          <div className="nl-more-glass-grid grid grid-cols-3 gap-2 px-4">
            {[...MORE_NAV, MORE_EXTRA].map((n) => (
              <Link
                key={n.to}
                to={n.to}
                onPointerEnter={() => prefetchSection(n.to)}
                onFocus={() => prefetchSection(n.to)}
                onPointerDown={(event) => {
                  prefetchSection(n.to);
                  if (event.isPrimary && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
                    event.preventDefault();
                    setMore(false);
                    void navigate({ to: n.to as never });
                  }
                }}
                onClick={() => setMore(false)}
                className={cn(
                  "nl-more-glass-item flex flex-col items-center gap-2 rounded-2xl border p-3 text-center text-xs font-medium",
                  isActive(path, n.to) ? "nl-more-glass-item-active" : "",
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
