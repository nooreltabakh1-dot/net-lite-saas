import { useMemo, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Copy, Eye, EyeOff, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { resetCurrentTenantIdCache, resolveCurrentTenantId } from "@/lib/tenant-context";
import { invalidateOfflineCustomerScopeResolution, lockOfflineProtection } from "@/lib/offline-customer-cache";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, ErrorBox, Loading, Pill, Segmented } from "@/components/app/common";
import { ConfirmDialog } from "@/components/app/confirm";
import { PackageDialog } from "@/components/app/package-dialog";
import { SectionBrandLogo } from "@/components/app/section-switcher-bar";
import { EtisalatIntro, WePurpleIntro } from "@/components/app/app-ready-overlay";
import { useRun } from "@/components/app/use-run";
import { deletePackage, setPackageVisibility } from "@/lib/actions";
import { packageSubscriberCountsQuery, packagesQuery, type Package } from "@/lib/data";
import { money } from "@/lib/rules";
import { SECTION_COLORS, priceListUrl, sectionKeyForSlug, sectionTabLabel, sortSections } from "@/lib/price-list";

export const Route = createFileRoute("/_authenticated/price-list")({
  head: () => ({
    meta: [
      { title: "لينك الباقات | Net Lite" },
      { name: "description", content: "لينك الباقات الذي يشاركه التاجر مع عملائه: باقات كل قسم وأسعارها." },
    ],
  }),
  component: PriceListPage,
});

type SectionRow = { id: string; name: string; slug: string };

function PriceListPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { run, busy } = useRun();
  const [dlg, setDlg] = useState<{ open: boolean; pkg: Package | null }>({ open: false, pkg: null });
  const [del, setDel] = useState<Package | null>(null);
  const [switching, setSwitching] = useState(false);
  // The section's own welcome screen plays while the switch happens, as it does in the app.
  const [intro, setIntro] = useState<"we" | "etisalat" | null>(null);

  const sectionsQuery = useQuery({
    queryKey: ["price-list-sections"],
    queryFn: async () => {
      const [{ data: userResult, error: userError }, activeId] = await Promise.all([supabase.auth.getUser(), resolveCurrentTenantId()]);
      if (userError || !userResult.user) throw userError ?? new Error("انتهت جلسة الدخول");
      if (!activeId) throw new Error("تعذر تحديد النشاط الحالي");
      const { data: memberships, error: membershipsError } = await (supabase as any)
        .from("tenant_memberships").select("tenant_id").eq("user_id", userResult.user.id).eq("status", "active");
      if (membershipsError) throw membershipsError;
      const ids = (memberships ?? []).map((item: { tenant_id: string }) => item.tenant_id);
      const { data: tenants, error: tenantsError } = await (supabase as any)
        .from("tenants").select("id,name,slug").in("id", ids);
      if (tenantsError) throw tenantsError;
      const ordered = sortSections((tenants ?? []) as SectionRow[]);
      return { activeId: activeId as string, sections: ordered };
    },
    staleTime: 15_000,
  });

  const linkQuery = useQuery({
    queryKey: ["price-list-link"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("merchant_price_link");
      if (error) throw error;
      return data as string;
    },
    staleTime: Infinity,
  });

  const pq = useQuery(packagesQuery());
  const cq = useQuery(packageSubscriberCountsQuery());

  const counts = cq.data ?? {};
  const sections = sectionsQuery.data?.sections ?? [];
  const activeId = sectionsQuery.data?.activeId ?? "";
  const activeSection = sections.find((section) => section.id === activeId) ?? sections[0] ?? null;
  const activeKey = sectionKeyForSlug(activeSection?.slug ?? null);

  // Mobile packages first, Home 4G (Air) last, then by price: the same order the
  // customer's page shows.
  const list = useMemo(() => {
    const rows = (pq.data ?? []).filter((p) => p.is_active);
    return [...rows].sort((a, b) => {
      const airA = a.type === "air" ? 1 : 0;
      const airB = b.type === "air" ? 1 : 0;
      if (airA !== airB) return airA - airB;
      return Number(a.price) - Number(b.price);
    });
  }, [pq.data]);

  const hiddenCount = list.filter((p) => !p.is_public).length;
  const url = linkQuery.data ? priceListUrl(linkQuery.data) : "";

  // The public price list is a paid-plan feature. The server refuses the token for a
  // free account, so the page says what the feature needs and points at the upgrade
  // instead of showing a link that leads nowhere.
  if (linkQuery.data === null) {
    return (
      <div className="space-y-4">
        <div className="flex justify-start">
          <button
            type="button"
            onClick={() => void navigate({ to: "/packages" })}
            aria-label="رجوع"
            className="inline-flex items-center gap-1 rounded-full border bg-card px-2.5 py-1 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowRight className="size-3.5" /> رجوع
          </button>
        </div>
        <Card className="space-y-3 p-4">
          <h1 className="text-2xl font-extrabold">لينك الباقات</h1>
          <p className="text-sm leading-6 text-muted-foreground">
            صفحة عرض الباقات جزء من الخطة المدفوعة: لينك واحد تشاركه مع عملائك، ويشوفوا فيه باقات كل قسم وأسعارها من غير تسجيل دخول.
          </p>
          <Button className="w-full" onClick={() => void navigate({ to: "/subscription" })}>اشترك في الخطة المدفوعة</Button>
          <p className="text-xs leading-5 text-muted-foreground">حسابك على الخطة المجانية أو اشتراكه انتهى. بعد الاشتراك أو خلال التجربة السارية، اللينك هيتفتح تلقائيًا.</p>
        </Card>
      </div>
    );
  }

  async function switchSection(section: SectionRow) {
    if (section.id === activeId || switching) return;
    setSwitching(true);
    const brand = sectionKeyForSlug(section.slug);
    setIntro(brand);
    const introMinimum = new Promise<void>((resolve) => window.setTimeout(resolve, 1600));
    try {
      const { error } = await supabase.rpc("set_current_tenant", { p_tenant_id: section.id });
      if (error) throw error;
      // The tap changes the account's current section, not just this page, so do what
      // the app's own switcher does: drop the cached tenant id and the offline scope,
      // then refresh every tenant-scoped query so the header brand, the switcher and
      // the rest of the shell move together with the packages shown here.
      resetCurrentTenantIdCache();
      invalidateOfflineCustomerScopeResolution();
      lockOfflineProtection();
      // The access token carries the section id, and the switch made that claim stale
      // server-side. Refresh the session first, otherwise every refetch below still
      // resolves the section the merchant came from.
      const { error: refreshError } = await supabase.auth.refreshSession();
      if (refreshError) console.warn("Section switched but the session token was not refreshed", refreshError);
      await qc.invalidateQueries();
      await Promise.all([sectionsQuery.refetch(), pq.refetch(), cq.refetch()]);
      await introMinimum;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر فتح القسم");
    } finally {
      setSwitching(false);
      setIntro(null);
    }
  }

  return (
    <div className="space-y-4">
      {intro && (
        <div className="fixed inset-0 z-[99999]" aria-live="polite" aria-label={intro === "we" ? "قسم وي" : "قسم اتصالات"}>
          {intro === "we" ? <WePurpleIntro /> : <EtisalatIntro />}
        </div>
      )}
      {/* Small back control at the top right, then the title on its own line. */}
      <div className="flex justify-start">
        <button
          type="button"
          onClick={() => void navigate({ to: "/packages" })}
          aria-label="رجوع"
          className="inline-flex items-center gap-1 rounded-full border bg-card px-2.5 py-1 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowRight className="size-3.5" /> رجوع
        </button>
      </div>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-extrabold">لينك الباقات</h1>
        <Button
          className="h-10 rounded-full px-4 text-white"
          style={{ background: SECTION_COLORS[activeKey].main }}
          onClick={() => setDlg({ open: true, pkg: null })}
        >
          <Plus className="size-4" /> باقة جديدة
        </Button>
      </div>

          <Card className="space-y-2">
        <p className="text-xs font-semibold text-muted-foreground">لينك باقاتك للعملاء</p>
        <div className="flex items-center gap-2">
          <input
            readOnly
            dir="ltr"
            value={url || "..."}
            onFocus={(event) => event.currentTarget.select()}
            aria-label="لينك الباقات"
            className="h-11 min-w-0 flex-1 rounded-xl border border-input bg-muted/40 px-3 text-sm font-semibold text-foreground"
          />
          <Button
            type="button"
            variant="outline"
            disabled={!url}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(url);
                toast.success("تم نسخ اللينك");
              } catch {
                toast.error("تعذر النسخ. انسخ اللينك يدويًا.");
              }
            }}
          >
            <Copy className="size-4" /> نسخ
          </Button>
        </div>
        <p className="text-[11px] leading-5 text-muted-foreground">اللينك ده بيفتح لعملائك باقاتك بس، من غير تسجيل دخول. الباقات المخفية مش هتظهر فيه.</p>
      </Card>

      {sectionsQuery.isLoading || pq.isLoading ? (
        <Loading />
      ) : sectionsQuery.error ? (
        <ErrorBox error={sectionsQuery.error} onRetry={() => void sectionsQuery.refetch()} />
      ) : pq.error ? (
        <ErrorBox error={pq.error} onRetry={() => void pq.refetch()} />
      ) : (
        <>
          {/* The same switcher the packages screen uses, so the indicator slides. */}
          <Segmented
            value={activeId}
            onChange={(next) => {
              const section = sections.find((item) => item.id === next);
              if (section) void switchSection(section);
            }}
            options={sections.map((section) => ({
              value: section.id,
              label: sectionTabLabel(sectionKeyForSlug(section.slug)),
              icon: <SectionBrandLogo brand={sectionKeyForSlug(section.slug)} className="size-5" />,
            }))}
          />

          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-muted-foreground">{list.length} باقة في {sectionTabLabel(activeKey)}</p>
            {hiddenCount > 0 && <Pill tone="warning">{hiddenCount} مخفية</Pill>}
          </div>

          {list.length === 0 ? (
            <EmptyState title="لا توجد باقات في هذا القسم" hint="أضف باقة لتظهر في اللينك." />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {list.map((p) => (
                <Card key={p.id} className={p.is_public ? "" : "opacity-70"}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 text-lg font-bold">
                        {p.name}
                        {p.type === "air" && <Pill tone="info">Home 4G</Pill>}
                        {!p.is_public && <Pill tone="warning">مخفية</Pill>}
                      </p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {Number(p.size_gb)} جيجا{Number(p.minutes) > 0 ? ` · ${Number(p.minutes)} دقيقة` : ""}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">{counts[p.id] ?? 0} مشترك</p>
                    </div>
                    <p className="shrink-0 text-lg font-bold">{money(Number(p.price))}</p>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={() => setDlg({ open: true, pkg: p })}>
                      <Pencil /> تعديل
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void run(() => setPackageVisibility(p.id, !p.is_public), p.is_public ? "تم إخفاء الباقة من اللينك" : "تم عرض الباقة في اللينك", ["packages"])}
                    >
                      {p.is_public ? <EyeOff /> : <Eye />} {p.is_public ? "عدم العرض" : "عرض"}
                    </Button>
                    <Button size="sm" variant="destructive-outline" onClick={() => setDel(p)}>
                      <Trash2 /> حذف
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </>
      )}

      <PackageDialog
        open={dlg.open}
        onOpenChange={(v) => setDlg((s) => ({ ...s, open: v }))}
        pkg={dlg.pkg}
        defaultType={dlg.pkg ? ((dlg.pkg.type as "mobile" | "air") ?? "mobile") : "mobile"}
        subscribers={dlg.pkg ? counts[dlg.pkg.id] ?? 0 : 0}
      />
      <ConfirmDialog
        open={!!del}
        onOpenChange={(v) => !v && setDel(null)}
        destructive
        title="حذف الباقة؟"
        description={del && (counts[del.id] ?? 0) > 0 ? `عليها ${counts[del.id]} مشترك. سيحتفظون بسعرهم الحالي لكن لن تُحدّث أسعارهم تلقائيًا بعد الحذف. الأفضل إخفاؤها من اللينك بدل حذفها.` : "سيتم حذف الباقة نهائيًا، ومش هتظهر في اللينك."}
        confirmLabel="حذف"
        onConfirm={async () => {
          if (del) await run(() => deletePackage(del.id), "تم حذف الباقة", ["packages", "customers"]);
        }}
      />
    </div>
  );
}
