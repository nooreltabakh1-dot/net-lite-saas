/**
 * Sanitizers for fields that hold numbers only.
 *
 * They clean what can be typed or pasted, and they change nothing else: the
 * value is still the same string the form stored before, so a stored phone
 * number keeps its leading zero and a price keeps its decimals.
 */

const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩";
const EXTENDED_ARABIC_INDIC = "۰۱۲۳۴۵۶۷۸۹";

/** Arabic-Indic digits typed on an Arabic keyboard become their Latin form. */
function normalizeDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (digit) => String(ARABIC_INDIC.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String(EXTENDED_ARABIC_INDIC.indexOf(digit)));
}

/** Digits only: phone numbers, line numbers, IMEI, days, counts. */
export function digitsOnly(value: string): string {
  return normalizeDigits(value).replace(/[^\d]/g, "");
}

/** Digits plus a single decimal point: prices, amounts, sizes. */
export function digitsWithDecimal(value: string): string {
  const cleaned = normalizeDigits(value)
    .replace(/[.,]/g, ".")
    .replace(/[^\d.]/g, "");
  const point = cleaned.indexOf(".");
  if (point < 0) return cleaned;
  return `${cleaned.slice(0, point + 1)}${cleaned.slice(point + 1).replace(/\./g, "")}`;
}
