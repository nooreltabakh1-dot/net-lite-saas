// Pure helpers for the merchant section switcher and the owner console.
// A "section" is one activity (tenant) of a merchant account: Etisalat or WE.
// Keep this file free of React and Supabase so it stays unit-testable.

import { ETISALAT_RENEWAL_DAYS, WE_RENEWAL_DAYS, isWeTenantSlug, type CycleDay } from "@/lib/rules";

export type MerchantSectionBrand = "we" | "etisalat";

export type MerchantSectionBrandMeta = {
  /** The section name exactly as the merchant sees it in their own switcher. */
  label: string;
  logoSrc: string;
  logoAlt: string;
  logoClassName: string;
};

export const SECTION_BRAND_META: Record<MerchantSectionBrand, MerchantSectionBrandMeta> = {
  we: {
    label: "قسم وي",
    logoSrc: "https://www.coreations.com/media/js0jww1m/we.png",
    logoAlt: "شعار WE",
    logoClassName: "h-6 w-7 object-contain",
  },
  etisalat: {
    label: "قسم اتصالات",
    logoSrc: "https://thumb.wikimedia.org/wikipedia/commons/thumb/9/9e/Etisalat_AR_Logo.svg/960px-Etisalat_AR_Logo.svg.png",
    logoAlt: "شعار اتصالات",
    logoClassName: "h-7 w-7 object-contain",
  },
};

export function sectionBrandForSlug(slug?: string | null): MerchantSectionBrand {
  return isWeTenantSlug(slug) ? "we" : "etisalat";
}

export function sectionBrandLabel(brand: MerchantSectionBrand): string {
  return SECTION_BRAND_META[brand].label;
}

/** Renewal days of the section's brand: [1, 16] for WE, [1, 15] for Etisalat. */
export function renewalDaysForBrand(brand: MerchantSectionBrand): readonly CycleDay[] {
  return brand === "we" ? WE_RENEWAL_DAYS : ETISALAT_RENEWAL_DAYS;
}

/** "يوم 1 و 15" — shown inside the section's own data, never in the switcher label. */
export function renewalDaysLabel(brand: MerchantSectionBrand): string {
  return `يوم ${renewalDaysForBrand(brand).join(" و ")}`;
}

/** Which sections an owner action applies to. */
export type SectionActionScope = "both" | "single";

export function resolveSectionTargets(
  scope: SectionActionScope,
  sections: readonly { tenantId: string }[],
  selectedTenantId: string,
): string[] {
  if (scope === "both") return sections.map((section) => section.tenantId);
  return sections.some((section) => section.tenantId === selectedTenantId) ? [selectedTenantId] : [];
}

/** How the owner reads the suspend dialog's scope in one line. */
export function sectionScopeLabel(
  scope: SectionActionScope,
  sections: readonly { tenantId: string; businessName: string }[],
  selectedTenantId: string,
): string {
  if (scope === "both") return "كل أقسام التاجر";
  return sections.find((section) => section.tenantId === selectedTenantId)?.businessName ?? "القسم المحدد";
}

/** Plain connected state for one section; a section that never reported presence says so. */
export function connectionStateLabel(input: { online: boolean; lastSeenAt: string | null }): string {
  if (input.online) return "متصل الآن";
  return input.lastSeenAt ? "غير متصل" : "لم يتصل بعد";
}
