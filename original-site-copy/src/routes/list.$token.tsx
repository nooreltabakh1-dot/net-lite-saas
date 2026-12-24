import { useState, type CSSProperties } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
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
/**
 * The customer's page is public and has no theme switch: it looks the same
 * whether the phone is in light or dark mode. Every colour here is written out
 * rather than taken from the app's theme tokens, which flip in dark mode and
 * left the package name invisible on a white card.
 */
const PAGE_BG = "#F7F7F8";
const PAGE_INK = "#111827";
const PAGE_MUTED = "#6B7280";
const PAGE_LINE = "rgba(17,24,39,0.10)";

/**
 * The app's section switcher is built from the app's theme tokens, so on this
 * public page they are pinned to their light values on the page container. The
 * switcher then keeps its own shape and colour whatever theme the app is in,
 * without the switcher itself being changed.
 */
const LIGHT_THEME = {
  "--background": "oklch(0.985 0.003 95)",
  "--foreground": "oklch(0.17 0.005 260)",
  "--card": "oklch(1 0 0)",
  "--card-foreground": "oklch(0.17 0.005 260)",
  "--secondary": "oklch(0.955 0.003 95)",
  "--secondary-foreground": "oklch(0.2 0.005 260)",
  "--muted": "oklch(0.955 0.003 95)",
  "--muted-foreground": "oklch(0.5 0.01 260)",
  "--accent": "oklch(0.94 0.004 95)",
  "--accent-foreground": "oklch(0.18 0.004 260)",
  "--border": "oklch(0.91 0.004 95)",
  "--input": "oklch(0.89 0.004 95)",
  "--ring": "oklch(0.45 0.01 260)",
  colorScheme: "light",
} as unknown as CSSProperties;

/** The card's own light: a border, a soft drop shadow and an inner highlight. */
const cardShell = {
  background: "linear-gradient(160deg, #FFFFFF 0%, #FFFFFF 60%, #FCFAFB 100%)",
  borderColor: "rgba(17, 24, 39, 0.10)",
  boxShadow:
    "0 1px 0 rgba(255,255,255,0.9) inset, 0 10px 22px -14px rgba(17,24,39,0.35), 0 2px 6px -4px rgba(17,24,39,0.18)",
} as const;

/** The sheen that makes the card catch light instead of sitting flat. */
const cardSheen = {
  background: "linear-gradient(118deg, rgba(255,255,255,0.95) 0%, rgba(255,255,255,0.35) 26%, rgba(255,255,255,0) 46%)",
} as const;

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
      <div dir="rtl" className="flex min-h-screen items-center justify-center text-sm" style={{ backgroundColor: PAGE_BG, color: PAGE_MUTED }}>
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
      <div dir="rtl" className="flex min-h-screen items-center justify-center px-6 text-center" style={{ backgroundColor: PAGE_BG, color: PAGE_INK }}>
        <div className="w-full max-w-sm rounded-2xl border bg-white p-6 shadow-[0_14px_32px_-20px_rgba(15,23,42,0.28)]" style={{ borderColor: PAGE_LINE }}>
          <h1 className="text-lg font-extrabold" style={{ color: PAGE_INK }}>الصفحة غير متاحة حاليًا</h1>
          <p className="mt-2 text-sm leading-6" style={{ color: PAGE_MUTED }}>مش بنقدر نعرض الباقات دلوقتي. جرّب تفتح اللينك تاني بعد شوية، ولو استمرت المشكلة كلّم التاجر اللي بعتلك اللينك.</p>
        </div>
      </div>
    );
  }

  // What kind of package the section holds, said once: only when every package
  // in it is the same kind. The renewal day follows the merchant's cycle.
  const packageKinds = new Set((current?.packages ?? []).map((pkg) => (pkg.type === "air" ? "air" : "mobile")));
  const kindLine = packageKinds.size === 1 ? (packageKinds.has("air") ? "باقة راوتر هوائي" : "باقة موبايل") : "";
  const metaLine = [kindLine, renewalLine()].filter(Boolean).join(" · ");

  return (
    <div
      dir="rtl"
      className="nl-public-page min-h-screen"
      style={{ ...LIGHT_THEME, backgroundColor: PAGE_BG, color: PAGE_INK, backgroundImage: `linear-gradient(180deg, ${colors.main}14 0%, transparent 22%)` }}
    >
      <div className="mx-auto w-full max-w-xl px-4 pb-12 pt-7">
        <p className="text-xs font-semibold" style={{ color: PAGE_MUTED }}>{current ? customerSectionLabel(current.key) : ""}</p>
        <h1 className="mt-1.5 text-2xl font-extrabold leading-tight" style={{ color: PAGE_INK }}>اختر باقتك على حسب راحتك</h1>
        <p className="mt-1.5 text-sm leading-6" style={{ color: PAGE_MUTED }}>الأسعار شاملة، والتجديد أول كل شهر. الحجز في خطوة واحدة على واتساب.</p>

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
              <span className="h-1.5 w-8 rounded-full" style={{ background: colors.main }} />
              <h2 className="text-lg font-extrabold" style={{ color: PAGE_INK }}>{sectionHeading(current.key)}</h2>
            </div>

            {/* Said once for the whole section instead of on every card: what
                kind of package these are, and when they renew. A section that
                mixes mobile and router says neither, because it would be wrong
                for half the list. */}
            {current.packages.length > 0 && metaLine && (
              <p className="mt-1.5 text-[11px] font-semibold" style={{ color: PAGE_MUTED }}>{metaLine}</p>
            )}

            {current.packages.length === 0 && (
              <p className="mt-4 rounded-2xl border border-dashed bg-white p-6 text-center text-sm" style={{ borderColor: PAGE_LINE, color: PAGE_MUTED }}>
                مفيش باقات معروضة في القسم ده حاليًا. جرّب القسم التاني أو كلّم التاجر.
              </p>
            )}

            <div className="mt-2.5 grid grid-cols-2 gap-2.5">
              {current.packages.map((pkg) => {
                const isRouter = pkg.type === "air";
                const minutes = Number(pkg.minutes) || 0;
                const size = Number(pkg.size_gb) || 0;
                const message = bookingMessage(current.name, pkg);
                const href = whatsappBookingUrl(current.whatsapp, message);
                // A lone mobile package fills the row, and its content spreads
                // across it: words on one side, price and button on the other,
                // the way the router strip reads. It never shrinks back to half
                // a row with a column of white beside it.
                const mobileCount = current.packages.filter((item) => item.type !== "air").length;
                const single = !isRouter && mobileCount === 1;
                // The name often already says it is a router; the label is only
                // added when it does not.
                const routerLabel = /راوتر/.test(pkg.name) ? "" : "باقة راوتر هوائي";
                const wide = isRouter || single;
                return (
                  <div
                    key={pkg.id}
                    className={`relative overflow-hidden rounded-2xl border ${wide ? "col-span-2 px-3.5 py-3" : "p-3"}`}
                    style={cardShell}
                  >
                    {/* The sheen: light catching the top corner, the way a real
                        card does, instead of a flat rectangle. */}
                    <span aria-hidden className="pointer-events-none absolute inset-0" style={cardSheen} />
                    <span
                      aria-hidden
                      className="absolute inset-x-0 top-0 h-[3px]"
                      style={{ background: `linear-gradient(90deg, ${colors.main}8c, ${colors.main})` }}
                    />

                    {isRouter ? (
                      <div className="relative flex items-center gap-2.5">
                        <div className="flex shrink-0 items-baseline gap-1" style={{ lineHeight: 1 }}>
                          <b className="text-[25px] font-extrabold" style={{ color: colors.main }}>{formatAmount(size)}</b>
                          <span className="text-[11px] font-bold" style={{ color: PAGE_MUTED }}>جيجا</span>
                        </div>
                        <p className="min-w-0 flex-1 truncate text-[11.5px] font-bold" style={{ color: PAGE_INK, lineHeight: 1.25 }}>
                          {pkg.name}
                          {routerLabel && <span className="font-semibold" style={{ color: PAGE_MUTED }}> · {routerLabel}</span>}
                        </p>
                        <p className="shrink-0 text-[19px] font-extrabold" style={{ color: colors.ink, lineHeight: 1.1 }}>
                          {formatAmount(pkg.price)}
                          <span className="ms-1 text-[11px] font-bold" style={{ color: PAGE_MUTED }}>جنيه</span>
                        </p>
                        {href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noreferrer"
                            className="shrink-0 rounded-[9px] px-3 py-1.5 text-[11px] font-extrabold text-white"
                            style={{ background: colors.ink }}
                          >
                            احجز
                          </a>
                        ) : null}
                      </div>
                    ) : single ? (
                      <div className="relative flex items-center gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-extrabold" style={{ color: PAGE_INK, lineHeight: 1.25 }}>{pkg.name}</p>
                          <div className="mt-1 flex items-baseline gap-1" style={{ lineHeight: 1 }}>
                            <b className="text-[27px] font-extrabold" style={{ color: colors.main }}>{formatAmount(size)}</b>
                            <span className="text-[11px] font-bold" style={{ color: PAGE_MUTED }}>جيجا</span>
                          </div>
                          {minutes > 0 && (
                            <p className="mt-0.5 text-[11px] font-semibold" style={{ color: PAGE_MUTED, lineHeight: 1.25 }}>
                              {formatAmount(minutes)} دقيقة
                            </p>
                          )}
                          {pkg.notes && <p className="mt-1 text-[10.5px] leading-4" style={{ color: PAGE_MUTED }}>{pkg.notes}</p>}
                        </div>
                        <div className="shrink-0 text-end">
                          <p className="text-[22px] font-extrabold" style={{ color: colors.ink, lineHeight: 1.1 }}>
                            {formatAmount(pkg.price)}
                            <span className="ms-1 text-[11.5px] font-bold" style={{ color: PAGE_MUTED }}>جنيه</span>
                          </p>
                          {href ? (
                            <a
                              href={href}
                              target="_blank"
                              rel="noreferrer"
                              className="mt-2 inline-flex rounded-[9px] px-3.5 py-1.5 text-[11px] font-extrabold text-white"
                              style={{ background: colors.ink }}
                            >
                              احجز
                            </a>
                          ) : (
                            <p className="mt-2 text-[10.5px]" style={{ color: PAGE_MUTED }}>الحجز غير متاح حاليًا.</p>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="relative">
                        <p className="truncate text-[12px] font-extrabold" style={{ color: PAGE_INK, lineHeight: 1.25 }}>{pkg.name}</p>
                        <div className="mt-1.5 flex items-baseline gap-1" style={{ lineHeight: 1 }}>
                          <b className="text-[27px] font-extrabold" style={{ color: colors.main }}>{formatAmount(size)}</b>
                          <span className="text-[11px] font-bold" style={{ color: PAGE_MUTED }}>جيجا</span>
                        </div>
                        {minutes > 0 && (
                          <p className="mt-0.5 text-[11px] font-semibold" style={{ color: PAGE_MUTED, lineHeight: 1.25 }}>
                            {formatAmount(minutes)} دقيقة
                          </p>
                        )}
                        <p className="mt-2 text-[22px] font-extrabold" style={{ color: colors.ink, lineHeight: 1.1 }}>
                          {formatAmount(pkg.price)}
                          <span className="ms-1 text-[11.5px] font-bold" style={{ color: PAGE_MUTED }}>جنيه</span>
                        </p>
                        {pkg.notes && <p className="mt-1.5 text-[10.5px] leading-4" style={{ color: PAGE_MUTED }}>{pkg.notes}</p>}
                        {href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-2 inline-flex rounded-[9px] px-3 py-1.5 text-[11px] font-extrabold text-white"
                            style={{ background: colors.ink }}
                          >
                            احجز
                          </a>
                        ) : (
                          <p className="mt-2 text-[10.5px] leading-4" style={{ color: PAGE_MUTED }}>الحجز على واتساب غير متاح حاليًا.</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        <p className="mt-8 text-center text-[11px] leading-5" style={{ color: PAGE_MUTED }}>الأسعار والتفاصيل من التاجر، والدفع والتوصيل يتفق عليهما معه.</p>
      </div>
    </div>
  );
}
