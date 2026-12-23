import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Loader2, MessageCircle, Smartphone } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { SectionBrandLogo } from "@/components/app/section-switcher-bar";
import {
  SECTION_COLORS,
  bookingMessage,
  formatAmount,
  renewalLine,
  sectionHeading,
  sectionTabLabel,
  whatsappBookingUrl,
  type PriceListPayload,
  type PriceListSection,
  type SectionKey,
} from "@/lib/price-list";

export const Route = createFileRoute("/list/$token")({
  head: () => ({
    meta: [
      { title: "باقاتنا وأسعارنا" },
      { name: "description", content: "اختر باقتك وشوف السعر والجيجات والدقائق، واحجز على واتساب." },
    ],
  }),
  component: PublicPriceList,
});

function PublicPriceList() {
  const { token } = Route.useParams();
  const [picked, setPicked] = useState<SectionKey | null>(null);

  const listQuery = useQuery({
    queryKey: ["public-price-list", token],
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("public_price_list", { p_token: token });
      if (error) throw error;
      return (data ?? null) as PriceListPayload | null;
    },
    retry: 1,
  });

  const sections: PriceListSection[] = listQuery.data?.sections ?? [];
  const current = sections.find((section) => section.key === picked) ?? sections[0] ?? null;
  const colors = current ? SECTION_COLORS[current.key] : SECTION_COLORS.etisalat;

  if (listQuery.isLoading) {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">
        <Loader2 className="ms-2 size-4 animate-spin" /> بنجهز الباقات...
      </div>
    );
  }

  if (!sections.length) {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-background px-6 text-center">
        <div>
          <h1 className="text-lg font-extrabold">اللينك غير متاح</h1>
          <p className="mt-2 text-sm text-muted-foreground">اللينك ده مش شغال أو صاحبه مش ناشر باقات حاليًا. اطلب من التاجر لينك جديد.</p>
        </div>
      </div>
    );
  }

  return (
    <div dir="rtl" className="min-h-screen" style={{ background: `linear-gradient(180deg, ${colors.soft} 0%, hsl(var(--background)) 46%)` }}>
      <div className="mx-auto w-full max-w-xl px-4 pb-10 pt-6">
        <p className="text-xs font-semibold" style={{ color: colors.ink }}>{current ? sectionTabLabel(current.key) : ""}</p>
        <h1 className="mt-1 text-2xl font-extrabold leading-tight text-foreground">اختر باقتك على حسب راحتك</h1>
        <p className="mt-1 text-sm text-muted-foreground">اضغط على القسم، شوف الباقات والأسعار، واحجز على واتساب في خطوة واحدة.</p>

        {sections.length > 1 && (
          <div role="tablist" aria-label="أقسام التاجر" className="mt-4 flex gap-1 rounded-2xl bg-muted p-1">
            {sections.map((section) => {
              const active = current?.key === section.key;
              const tone = SECTION_COLORS[section.key];
              return (
                <button
                  key={section.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setPicked(section.key)}
                  className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-extrabold transition-colors ${active ? "text-white shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                  style={active ? { background: tone.main } : undefined}
                >
                  <SectionBrandLogo brand={section.key} className="size-5" />
                  {sectionTabLabel(section.key)}
                </button>
              );
            })}
          </div>
        )}

        {current && (
          <>
            <div className="mt-6 flex items-center gap-2">
              <span className="h-1.5 w-8 rounded-full" style={{ background: colors.main }} />
              <h2 className="text-lg font-extrabold" style={{ color: colors.ink }}>{sectionHeading(current.key)}</h2>
            </div>

            <div className="mt-3 space-y-3">
              {current.packages.map((pkg) => {
                const figures = [
                  { label: "جيجابايت", value: Number(pkg.size_gb) || 0 },
                  { label: "دقائق", value: Number(pkg.minutes) || 0 },
                ].filter((figure) => figure.value > 0);
                const message = bookingMessage(current.name, pkg);
                const href = whatsappBookingUrl(current.whatsapp, message);
                return (
                  <div key={pkg.id} className="rounded-2xl border bg-card p-4" style={{ borderColor: `${colors.main}33`, boxShadow: "0 10px 28px -24px rgba(0,0,0,0.45)" }}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
                          <Smartphone className="size-3.5" /> {pkg.type === "air" ? "باقة راوتر هوائي" : "باقة موبايل"}
                        </p>
                        <p className="mt-0.5 text-sm font-extrabold text-foreground">{pkg.name}</p>
                      </div>
                      <div className="shrink-0 text-end">
                        <p className="text-xl font-extrabold leading-tight" style={{ color: colors.main }}>
                          {formatAmount(pkg.price)} <span className="text-xs font-bold text-muted-foreground">جنيه</span>
                        </p>
                        <p className="mt-0.5 text-[10px] font-semibold text-muted-foreground">{renewalLine()}</p>
                      </div>
                    </div>

                    {/* Only figures with a real value: a zero minutes figure would be noise. */}
                    <div className={`mt-3 grid gap-2 rounded-xl bg-muted/60 p-3 text-center ${figures.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
                      {figures.map((figure) => (
                        <div key={figure.label}>
                          <p className="text-base font-extrabold leading-tight text-foreground">{formatAmount(figure.value)}</p>
                          <p className="mt-0.5 text-[10px] font-semibold text-muted-foreground">{figure.label}</p>
                        </div>
                      ))}
                    </div>

                    {pkg.notes && <p className="mt-2 rounded-xl bg-muted/60 p-2.5 text-[11px] leading-5 text-muted-foreground">{pkg.notes}</p>}

                    {href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-3 flex h-11 items-center justify-center gap-2 rounded-xl text-sm font-extrabold text-white"
                        style={{ background: colors.main }}
                      >
                        <MessageCircle className="size-4" /> احجز
                      </a>
                    ) : (
                      <p className="mt-3 rounded-xl bg-muted p-2 text-center text-[11px] text-muted-foreground">الحجز على واتساب غير متاح حاليًا. تواصل مع التاجر.</p>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        <p className="mt-8 text-center text-[11px] text-muted-foreground">الأسعار والتفاصيل من التاجر، والدفع والتوصيل يتفق عليهما معه.</p>
      </div>
    </div>
  );
}
