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
  /** The network that section runs on, e.g. WE or اتصالات, from its slug. */
  network?: string;
  /** The renewal line printed with the package, e.g. "تجديد يوم 15 من كل شهر". */
  renewal?: string;
};

function label(type: string): string {
  return type === "air" ? "Air" : "موبايل";
}

export function packageLines(
  packages: PromptPackage[],
  options: { sections?: number; single?: boolean } = {},
): string[] {
  if (!packages.length) return [];
  const names = new Set(packages.map((item) => item.name.trim()).filter(Boolean));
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
    const price = `${item.price} جنيه`;
    // One price in the whole list: the money mark points at it. With two or
    // more it would have to sit on every line, which is exactly what the emoji
    // rule forbids, and marking only the first price reads like a special case.
    facts.push(options.single ? `💰 ${price}` : price);

    const tail: string[] = [];
    // The type marker appears where it tells two lines apart: an Air package is
    // a router for the home, a mobile package needs no label to be understood.
    if (item.type === "air") tail.push("راوتر Air");
    else if (names.size > 1 && item.name.trim()) tail.push(item.name.trim());
    if ((options.sections ?? 1) > 1 && sections.size > 1 && (item.section ?? "").trim()) {
      tail.push(item.section!.trim());
    }

    return `• ${facts.join(" · ")}${tail.length ? ` · ${tail.join(" · ")}` : ""}`;
  });
}
