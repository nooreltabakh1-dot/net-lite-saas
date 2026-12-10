import { useEffect, useState } from "react";
import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { LayoutDashboard, Store, ClipboardList, Bot, LogOut, Moon, Sun, ShieldCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/app/logo";
import { Loading } from "@/components/app/common";
import { cn } from "@/lib/utils";

const items = [
  { to: "/platform", label: "نظرة عامة", icon: LayoutDashboard },
  { to: "/platform#tenants", label: "إدارة التجار", icon: Store },
  { to: "/platform#applications", label: "طلبات الانضمام", icon: ClipboardList },
  { to: "/assistant", label: "المساعد الذكي", icon: Bot },
];

export function PlatformShell() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);
  async function signOut() {
    await supabase.auth.signOut();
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
            <Link key={item.to} to={item.to as "/platform"} className={cn("flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium", path === item.to ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground")}>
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
        <div className="mx-auto max-w-6xl px-4 py-5 md:px-6 md:py-8"><Outlet /></div>
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        {items.map((item) => <Link key={item.to} to={item.to as "/platform"} className={cn("flex flex-col items-center gap-1 py-2 text-[10px] font-medium", path === item.to ? "text-foreground" : "text-muted-foreground")}><item.icon className="size-5" />{item.label}</Link>)}
      </nav>
    </div>
  );
}

export function AppShell() {
  const owner = useQuery({
    queryKey: ["is-platform-owner"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("is_owner");
      if (error) throw error;
      return data === true;
    },
    staleTime: Infinity,
  });
  const path = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  useEffect(() => {
    if (owner.data && !path.startsWith("/platform") && !path.startsWith("/assistant")) {
      void navigate({ to: "/platform", replace: true });
    }
  }, [owner.data, path, navigate]);
  if (owner.isLoading) return <Loading />;
  if (owner.error) return <div className="p-6 text-center text-sm text-destructive">تعذر التحقق من صلاحيات الحساب. حدّث الصفحة أو سجّل الدخول مرة أخرى.</div>;
  if (owner.data) return <PlatformShell />;
  return <TenantAppShell />;
}

function TenantAppShell() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [more, setMore] = useState(false);
  const [dark, setDark] = useState(false);
  const navigate = useNavigate();
  const owner = useQuery({
    queryKey: ["is-tenant-admin"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("is_tenant_admin");
      if (error) throw error;
      return data === true;
    },
    staleTime: Infinity,
  });
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);
  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem("nl-theme", next ? "dark" : "light");
  }
  async function signOut() {
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }
  const NAV = [
    { to: "/dashboard", label: "الرئيسية", icon: LayoutDashboard },
    { to: "/customers", label: "العملاء", icon: Store },
    { to: "/subscriptions", label: "الاشتراكات", icon: Store },
    { to: "/bookings", label: "الحجوزات والتفعيل", icon: ClipboardList },
    { to: "/renewals", label: "التجديدات", icon: ClipboardList },
    { to: "/invoices", label: "الفواتير", icon: ClipboardList },
    { to: "/debts", label: "المديونيات", icon: ClipboardList },
    { to: "/groups", label: "المجموعات", icon: Store },
    { to: "/search", label: "البحث المتقدم", icon: Store },
    { to: "/archive", label: "الأرشيف", icon: Store },
    { to: "/packages", label: "الباقات والأسعار", icon: Store },
    { to: "/settings", label: "الإعدادات", icon: Store },
    { to: "/assistant", label: "المساعد الذكي", icon: Bot },
  ];
  if (owner.isLoading) return <Loading />;
  return (
    <div className="min-h-dvh bg-background">
      <aside className="fixed inset-y-0 start-0 z-30 hidden w-64 flex-col border-e bg-sidebar lg:flex">
        <div className="flex h-16 items-center border-b px-5"><Logo /></div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto p-3">
          {NAV.map((n) => <Link key={n.to} to={n.to as "/dashboard"} className={cn("flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium", path === n.to || path.startsWith(n.to + "/") ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground")}><n.icon className="size-4" />{n.label}</Link>)}
        </nav>
        <div className="flex gap-2 border-t p-3"><Button variant="outline" size="icon" onClick={toggleTheme}>{dark ? <Sun /> : <Moon />}</Button><Button variant="outline" className="flex-1" onClick={signOut}><LogOut /> تسجيل الخروج</Button></div>
      </aside>
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b bg-background/90 px-4 backdrop-blur lg:hidden"><Logo /><div className="flex gap-1"><Button variant="ghost" size="icon" onClick={toggleTheme}>{dark ? <Sun /> : <Moon />}</Button><Button variant="ghost" size="icon" onClick={signOut}><LogOut /></Button></div></header>
      <main className="pb-8 lg:ms-64"><div className="mx-auto max-w-5xl px-4 py-5 md:px-6 md:py-8">{owner.data === false ? <div className="rounded-xl border p-6 text-center"><p className="font-semibold">هذا الحساب غير مصرح له بإدارة النشاط.</p><Button className="mt-4" variant="outline" onClick={signOut}>تسجيل الخروج</Button></div> : <Outlet />}</div></main>
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">{NAV.slice(0,4).map((n)=><Link key={n.to} to={n.to as "/dashboard"} className={cn("flex flex-col items-center gap-1 py-2.5 text-[11px]",path===n.to?"text-foreground":"text-muted-foreground")}><n.icon className="size-5"/>{n.label}</Link>)}<button className="py-2 text-xs" onClick={()=>setMore(!more)}>المزيد</button></nav>
      {more && <div className="fixed inset-x-2 bottom-16 z-40 rounded-xl border bg-background p-3 shadow-xl grid grid-cols-3 gap-2">{NAV.slice(4).map(n=><Link key={n.to} to={n.to as "/dashboard"} onClick={()=>setMore(false)} className="rounded-lg p-2 text-center text-xs hover:bg-accent">{n.label}</Link>)}</div>}
    </div>
  );
}
