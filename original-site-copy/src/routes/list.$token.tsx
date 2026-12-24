import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Loader2, MessageCircle, Smartphone } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { SectionBrandLogo } from "@/components/app/section-switcher-bar";
import { Segmented } from "@/components/app/common";
import {
  SECTION_COLORS,
  bookingMessage,
  formatAmount,
  renewalLine,
  sectionHeading,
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

/** The toggle keeps the section's own label: WE in English, اتصالات in Arabic. */
function customerSectionLabel(key: SectionKey): string {
  return key === "we" ? "WE" : "اتصالات";
}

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
  // The section colour is kept for the two things the customer acts on: the price
  // and the booking button. Everything else stays neutral so the page has hierarchy.
  const colors = current ? SECTION_COLORS[current.key] : SECTION_COLORS.etisalat;

  if (listQuery.isLoading) {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">
        <Loader2 className="ms-2 size-4 animate-spin" /> بنجهز الباقات...
      </div>
    );
  }

  // Nothing to show: the token is unknown, or the merchant's access has lapsed, or the
  // section list is empty. The customer sees one calm, neutral page. It never says why,
  // never blames the merchant, and never sends them after a new link - the same link
  // starts working again on its own once the merchant's plan is back.
  if (!sections.length) {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-background px-6 text-center">
        <div className="w-full max-w-sm rounded-2xl border border-black/[0.08] bg-card p-6 shadow-[0_14px_32px_-20px_rgba(15,23,42,0.28)] dark:border-white/10">
          <h1 className="text-lg font-extrabold text-foreground">الصفحة غير متاحة حاليًا</h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">مش بنقدر نعرض الباقات دلوقتي. جرّب تفتح اللينك تاني بعد شوية، ولو استمرت المشكلة كلّم التاجر اللي بعتلك اللينك.</p>
        </div>
      </div>
    );
  }

  return (
    <div dir="rtl" className="min-h-screen bg-background" style={{ backgroundImage: `linear-gradient(180deg, ${colors.soft} 0%, transparent 42%)` }}>
      <div className="mx-auto w-full max-w-xl px-4 pb-12 pt-7">
        <p className="text-xs font-semibold text-muted-foreground">{current ? customerSectionLabel(current.key) : ""}</p>
        <h1 className="mt-1.5 text-2xl font-extrabold leading-tight text-foreground">اختر باقتك على حسب راحتك</h1>
        <p className="mt-1.5 text-sm leading-6 text-muted-foreground">اضغط على القسم، شوف الباقات والأسعار، واحجز على واتساب في خطوة واحدة.</p>

        {sections.length > 1 && (
          <div className="mt-5">
            {/* The app's own switcher, so the indicator slides to the tapped section. */}
            <Segmented
              value={current?.key ?? sections[0].key}
              onChange={(next) => setPicked(next)}
              options={sections.map((section) => ({
                value: section.key,
                label: customerSectionLabel(section.key),
                icon: <SectionBrandLogo brand={section.key} className="size-5" />,
              }))}
            />
          </div>
        )}

        {current && (
          <>
            <div className="mt-7 flex items-center gap-2">
              <span className="h-1.5 w-8 rounded-full bg-foreground/70" />
              <h2 className="text-lg font-extrabold text-foreground">{sectionHeading(current.key)}</h2>
            </div>

            {current.packages.length === 0 && (
              <p className="mt-4 rounded-2xl border border-dashed bg-card p-6 text-center text-sm text-muted-foreground">
                مفيش باقات معروضة في القسم ده حاليًا. جرّب القسم التاني أو كلّم التاجر.
              </p>
            )}

            <div className="mt-3 space-y-4">
              {current.packages.map((pkg) => {
                const figures = [
                  { label: "جيجابايت", value: Number(pkg.size_gb) || 0 },
                  { label: "دقائق", value: Number(pkg.minutes) || 0 },
                ].filter((figure) => figure.value > 0);
                const message = bookingMessage(current.name, pkg);
                const href = whatsappBookingUrl(current.whatsapp, message);
                return (
                  <div key={pkg.id} className="rounded-2xl border border-black/[0.08] bg-card p-5 shadow-[0_14px_32px_-20px_rgba(15,23,42,0.28)] dark:border-white/10">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
                          <Smartphone className="size-3.5" /> {pkg.type === "air" ? "باقة راوتر هوائي" : "باقة موبايل"}
                        </p>
                        <p className="mt-1.5 text-sm font-extrabold leading-6 text-foreground">{pkg.name}</p>
                      </div>
                      <div className="shrink-0 text-end">
                        <p className="text-xl font-extrabold leading-tight" style={{ color: colors.main }}>
                          {formatAmount(pkg.price)} <span className="text-xs font-bold text-muted-foreground">جنيه</span>
                        </p>
                        <p className="mt-1.5 text-[10px] font-semibold leading-4 text-muted-foreground">{renewalLine()}</p>
                      </div>
                    </div>

                    {/* Only figures with a real value: a zero minutes figure would be noise. */}
                    <div className={`mt-5 grid gap-2 rounded-xl bg-muted/60 p-3.5 text-center ${figures.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
                      {figures.map((figure) => (
                        <div key={figure.label}>
                          <p className="text-base font-extrabold leading-tight text-foreground">{formatAmount(figure.value)}</p>
                          <p className="mt-1 text-[10px] font-semibold text-muted-foreground">{figure.label}</p>
                        </div>
                      ))}
                    </div>

                    {pkg.notes && <p className="mt-3 rounded-xl bg-muted/60 p-3 text-[11px] leading-5 text-muted-foreground">{pkg.notes}</p>}

                    {href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-5 flex h-11 items-center justify-center gap-2 rounded-xl text-sm font-extrabold text-white"
                        style={{ background: "#25D366" }}
                      >
                        <MessageCircle className="size-4" /> احجز
                      </a>
                    ) : (
                      <p className="mt-5 rounded-xl bg-muted p-2 text-center text-[11px] text-muted-foreground">الحجز على واتساب غير متاح حاليًا. تواصل مع التاجر.</p>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        <p className="mt-8 text-center text-[11px] leading-5 text-muted-foreground">الأسعار والتفاصيل من التاجر، والدفع والتوصيل يتفق عليهما معه.</p>
      </div>
    </div>
  );
}
