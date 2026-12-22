/**
 * The merchant's own name and WhatsApp number: the rules the settings card and
 * the signup form share, so the browser and the server agree on what is valid
 * and on the stored shape (01xxxxxxxxx, never +20, never spaces).
 */

/** Normalises anything a merchant might type to 01xxxxxxxxx. */
export function normalizeEgyptMobile(raw: string | null | undefined): string {
  let digits = String(raw ?? "").replace(/[^\d]/g, "");
  if (digits.startsWith("0020")) digits = digits.slice(4);
  else if (digits.startsWith("20") && digits.length === 12) digits = digits.slice(2);
  if (digits.startsWith("1") && digits.length === 10) digits = "0" + digits;
  return digits;
}

/** A real Egyptian mobile: 010, 011, 012 or 015 followed by eight digits. */
export function isValidEgyptMobile(raw: string | null | undefined): boolean {
  return /^01[0125]\d{8}$/.test(normalizeEgyptMobile(raw));
}

export type MerchantContactValidation =
  | { ok: true; name: string; phone: string }
  | { ok: false; field: "name" | "phone"; message: string };

/** Validates both fields together and returns the values as they should be stored. */
export function validateMerchantContact(name: string | null | undefined, phone: string | null | undefined): MerchantContactValidation {
  const trimmedName = String(name ?? "").trim().replace(/\s+/g, " ");
  if (trimmedName.length < 2) return { ok: false, field: "name", message: "اكتب اسمك أولًا." };
  if (trimmedName.length > 120) return { ok: false, field: "name", message: "الاسم أطول من المسموح." };
  const normalizedPhone = normalizeEgyptMobile(phone);
  if (!normalizedPhone) return { ok: false, field: "phone", message: "اكتب رقم الواتساب الخاص بك." };
  if (!isValidEgyptMobile(normalizedPhone)) {
    return { ok: false, field: "phone", message: "اكتب رقم موبايل مصري صحيح، مثل 01012345678." };
  }
  return { ok: true, name: trimmedName, phone: normalizedPhone };
}
