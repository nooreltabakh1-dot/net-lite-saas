import type { ReactNode } from "react";
import { MessageCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { SECTION_BRAND_META, type MerchantSectionBrand } from "@/lib/section-switcher";

/**
 * The brand logo the merchant's own section switcher uses. Both the merchant
 * switcher and the owner console render this, so the two can never drift.
 */
export function SectionBrandLogo({ brand, className }: { brand: MerchantSectionBrand; className?: string }) {
  const meta = SECTION_BRAND_META[brand];
  return (
    <img
      src={meta.logoSrc}
      alt={meta.logoAlt}
      className={cn(meta.logoClassName, className)}
      loading="eager"
      decoding="async"
    />
  );
}

export type SectionSwitcherItem = {
  id: string;
  brand: MerchantSectionBrand;
  label?: string;
  /** Small trailing marker, e.g. the section's connected state. */
  badge?: ReactNode;
  /** WhatsApp state of this section, from the same tenant_whatsapp_sessions row the section page reads. */
  whatsappConnected?: boolean;
};

/**
 * The section bar. Same pill container, circular logo chip, border and shadow
 * as the merchant's own section switcher (nl-tenant-section-*), laid out as a
 * row so the owner can pick one section of the merchant's account.
 */
export function SectionSwitcherBar({
  sections,
  value,
  onChange,
  ariaLabel = "أقسام التاجر",
  className,
}: {
  sections: SectionSwitcherItem[];
  value: string;
  onChange: (sectionId: string) => void;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "flex max-w-full gap-1.5 overflow-x-auto rounded-full border border-white/60 bg-background p-1.5 shadow-lg [scrollbar-width:none] dark:border-white/10",
        className,
      )}
    >
      {sections.map((section) => {
        const active = section.id === value;
        return (
          <button
            key={section.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(section.id)}
            className={cn(
              "flex shrink-0 items-center gap-2 rounded-full border px-2.5 py-1.5 text-sm font-medium transition-all",
              active
                ? "border-primary bg-primary/10 text-foreground shadow-sm"
                : "border-border/80 bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border/80 bg-background shadow-sm">
              <SectionBrandLogo brand={section.brand} />
            </span>
            <span className="whitespace-nowrap">{section.label ?? SECTION_BRAND_META[section.brand].label}</span>
            {section.whatsappConnected !== undefined && (
              <span
                role="img"
                aria-label={section.whatsappConnected ? "واتساب متصل" : "واتساب غير متصل"}
                title={section.whatsappConnected ? "واتساب متصل" : "واتساب غير متصل"}
                className={cn(
                  "relative flex size-5 shrink-0 items-center justify-center rounded-full border",
                  section.whatsappConnected
                    ? "border-emerald-200 bg-emerald-50 text-emerald-600"
                    : "border-border bg-muted text-muted-foreground",
                )}
              >
                <MessageCircle className="size-3" />
                {!section.whatsappConnected && (
                  <span aria-hidden="true" className="absolute h-px w-3 rotate-45 bg-current" />
                )}
              </span>
            )}
            {section.badge}
          </button>
        );
      })}
    </div>
  );
}
