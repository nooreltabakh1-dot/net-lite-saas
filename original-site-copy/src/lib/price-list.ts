// Public price list: one stable link per merchant account, and the customer page
// that reads it. Pure helpers only, so the wording and the URL shape are testable.

import { sectionKeyForSlug, sectionLabel, type SectionKey } from "@/lib/section-requests";

// Re-exported so the pages can take the section key from one module.
export { sectionKeyForSlug };
export type { SectionKey };

export const PRICE_LIST_ORIGIN = "https://net.lite1.workers.dev";

/** The link a merchant shares. The token belongs to the account, so it never changes. */
export function priceListUrl(token: string): string {
  return `${PRICE_LIST_ORIGIN}/list/${token}`;
}

export type PriceListPackage = {
  id: string;
  name: string;
  price: number;
  size_gb: number;
  minutes: number;
  notes: string;
};

export type PriceListSection = {
  key: SectionKey;
  name: string;
  business: string;
  whatsapp: string;
  packages: PriceListPackage[];
};

export type PriceListPayload = { sections: PriceListSection[] };

/** Etisalat red, WE purple: the customer's page takes the colour of the section it shows. */
export const SECTION_COLORS: Record<SectionKey, { main: string; soft: string; ink: string }> = {
  etisalat: { main: "#E4002B", soft: "#FDECEE", ink: "#8C0019" },
  we: { main: "#5C2D91", soft: "#F2ECFA", ink: "#3B1D63" },
};

/** The order the merchant's tabs and the customer's buttons use: Etisalat, then WE. */
export function sortSections<T extends { slug?: string | null; key?: SectionKey }>(sections: T[]): T[] {
  const keyOf = (item: T): SectionKey => item.key ?? sectionKeyForSlug(item.slug ?? null);
  return [...sections].sort((a, b) => (keyOf(a) === "etisalat" ? 0 : 1) - (keyOf(b) === "etisalat" ? 0 : 1));
}

export function sectionHeading(key: SectionKey): string {
  return key === "we" ? "باقات وي" : "باقات اتصالات";
}

export function sectionTabLabel(key: SectionKey): string {
  return sectionLabel(key);
}

/** The message the customer sends when they tap احجز. */
export function bookingMessage(sectionName: string, pkg: PriceListPackage): string {
  return `مرحبًا 👋 عايز أحجز ${pkg.name} بسعر ${formatPrice(pkg.price)} من ${sectionName}.`;
}

export function formatPrice(value: number): string {
  return new Intl.NumberFormat("ar-EG-u-nu-latn", { maximumFractionDigits: 2 }).format(Number(value) || 0);
}

export function formatAmount(value: number): string {
  return new Intl.NumberFormat("ar-EG-u-nu-latn", { maximumFractionDigits: 2 }).format(Number(value) || 0);
}

/** wa.me wants the number in international form without a plus sign. */
export function whatsappBookingUrl(number: string | null | undefined, message: string): string | null {
  const digits = String(number ?? "").replace(/[^0-9]/g, "");
  if (!digits) return null;
  const international = digits.startsWith("0") ? `20${digits.slice(1)}` : digits;
  return `https://wa.me/${international}?text=${encodeURIComponent(message)}`;
}
