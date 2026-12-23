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
        <p className="text-xs font-semibold" style={{ color: colors.ink }}>{current?.business || ""}</p>
        <h1 className="mt-1 text-2xl font-extrabold leading-tight text-foreground">اختر باقتك على حسب راحتك</h1>
        <p className="mt-1 text-sm text-muted-foreground">اضغط على القسم، شوف الباقات والأسعار، واحجز على واتساب في خطوة واحدة.</p>

        {sections.length > 1 && (
          <div className="mt-4 grid grid-cols-2 gap-2">
            {sections.map((section) => {
              const active = current?.key === section.key;
              const tone = SECTION_COLORS[section.key];
              return (
                <button
                  key={section.key}
                  type="button"
                  onClick={() => setPicked(section.key)}
                  aria-pressed={active}
                  className="flex items-center justify-center gap-2 rounded-2xl border bg-card px-3 py-3 text-sm font-extrabold transition-shadow"
                  style={active
                    ? { borderColor: tone.main, color: tone.ink, boxShadow: `0 10px 24px -18px ${tone.main}` }
                    : { borderColor: "hsl(var(--border))", color: "hsl(var(--muted-foreground))" }}
                >
                  <SectionBrandLogo brand={section.key} className="size-6" />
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
                const message = bookingMessage(current.name, pkg);
                const href = whatsappBookingUrl(current.whatsapp, message);
                return (
                  <div key={pkg.id} className="rounded-2xl border bg-card p-4" style={{ borderColor: `${colors.main}33`, boxShadow: "0 10px 28px -24px rgba(0,0,0,0.45)" }}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
                          <Smartphone className="size-3.5" /> {pkg.type === "air" ? "باقة راوتر" : "باقة موبايل"}
                        </p>
                        <p className="mt-0.5 text-sm font-extrabold text-foreground">{sectionTabLabel(current.key)}</p>
                      </div>
                      <div className="shrink-0 text-end">
                        <p className="text-xl font-extrabold leading-tight" style={{ color: colors.main }}>
                          {formatAmount(pkg.price)} <span className="text-xs font-bold text-muted-foreground">جنيه</span>
                        </p>
                        <p className="mt-0.5 text-[10px] font-semibold text-muted-foreground">{renewalLine()}</p>
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-muted/60 p-3 text-center">
                      <div>
                        <p className="text-base font-extrabold leading-tight text-foreground">{formatAmount(pkg.size_gb)}</p>
                        <p className="mt-0.5 text-[10px] font-semibold text-muted-foreground">الجيجابايت</p>
                      </div>
                      <div>
                        <p className="text-base font-extrabold leading-tight text-foreground">{formatAmount(pkg.minutes)}</p>
                        <p className="mt-0.5 text-[10px] font-semibold text-muted-foreground">الدقائق</p>
                      </div>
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
