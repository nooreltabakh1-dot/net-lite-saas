import type { ActiveCustomerListItem, ArchivedCustomerListItem, BookingCustomerListItem, CustomerWithLines, SearchCustomerListItem } from "./data";

export function normalizeQuery(q: string): string {
  return q
    .trim()
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي");
}

/** Matches by name, WhatsApp, renewal, activation, line, family/Emerald number or IMEI. */
export function customerMatches(c: CustomerWithLines | ActiveCustomerListItem | ArchivedCustomerListItem | BookingCustomerListItem | SearchCustomerListItem, rawQ: string): boolean {
  const q = normalizeQuery(rawQ);
  if (!q) return true;
  const digits = q.replace(/\D/g, "");
  const fields = [c.name, c.notes];
  const numbers = [c.whatsapp_number, c.renewal_number];
  for (const s of c.subscriptions ?? []) {
    fields.push(s.label, s.package_name);
    numbers.push(s.activation_number, s.line_number, s.family_number, s.imei);
  }
  if (fields.some((f) => normalizeQuery(f ?? "").includes(q))) return true;
  if (digits.length >= 3 && numbers.some((n) => (n ?? "").replace(/\D/g, "").includes(digits))) return true;
  return false;
}
