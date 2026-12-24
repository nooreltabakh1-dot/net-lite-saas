/**
 * How a package is described to the assistant.
 *
 * A customer reading a price list needs the facts that tell two packages
 * apart - data, minutes, price - not the merchant's internal label, which is
 * often the same word on every line. So the facts lead, and the name, the type
 * or the section only appear when they actually differ between the packages
 * being shown.
 */

export type PromptPackage = {
  name: string;
  type: string;
  sizeGb: number;
  minutes: number;
  price: number;
  /** The section that owns the package, used only when a number serves several. */
  section?: string;
  /** The renewal line printed with the package, e.g. "تجديد يوم 15 من كل شهر". */
  renewal?: string;
};

function label(type: string): string {
  return type === "air" ? "Air" : "موبايل";
}

export function packageLines(
  packages: PromptPackage[],
  options: { sections: number } = { sections: 1 },
): string[] {
  if (!packages.length) return [];
  const names = new Set(packages.map((item) => item.name.trim()).filter(Boolean));
  const types = new Set(packages.map((item) => item.type));
  const sections = new Set(packages.map((item) => (item.section ?? "").trim()).filter(Boolean));

  return packages.map((item) => {
    const facts: string[] = [];
    if (item.sizeGb > 0) facts.push(`${item.sizeGb} جيجا`);
    if (item.minutes > 0) {
      facts.push(`${item.minutes} دقيقة`);
    } else if (item.type !== "air") {
      // No minutes is a fact about a mobile package, not a missing field: it is
      // what tells it apart from the same data with minutes. Air packages never
      // carry minutes, so there it would be noise.
      facts.push("بدون دقايق");
    }
    facts.push(`${item.price} جنيه`);

    const qualifiers: string[] = [];
    if (types.size > 1) qualifiers.push(label(item.type));
    if (names.size > 1 && item.name.trim()) qualifiers.push(item.name.trim());
    if (options.sections > 1 && sections.size > 1 && (item.section ?? "").trim()) {
      qualifiers.push(item.section!.trim());
    }

    return `- ${facts.join(" · ")}${qualifiers.length ? ` (${qualifiers.join("، ")})` : ""}`;
  });
}
