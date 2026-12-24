/**
 * Which network a mobile number belongs to, and what the bot says when a
 * customer offers a number from a different one.
 *
 * The map is data, not code: it lives in the platform settings row so a wrong
 * prefix is one row edit away, and the default here matches it so the check
 * works before the migration lands.
 */

export type NetworkPrefixes = Record<string, string[]>;

export const DEFAULT_NETWORK_PREFIXES: NetworkPrefixes = {
  etisalat: ["011"],
  we: ["015"],
};

/** The Arabic label each network carries in the prompt. */
export const NETWORK_LABELS: Record<string, string> = {
  etisalat: "اتصالات",
  we: "وي",
};

/** Reads the stored map, falling back to the confirmed prefixes. */
export function readNetworkPrefixes(row: { network_prefixes?: unknown } | null | undefined): NetworkPrefixes {
  const raw = row?.network_prefixes;
  if (!raw || typeof raw !== "object") return DEFAULT_NETWORK_PREFIXES;
  const map: NetworkPrefixes = {};
  for (const [network, value] of Object.entries(raw as Record<string, unknown>)) {
    const list = Array.isArray(value) ? value.map((item) => String(item ?? "").trim()).filter(Boolean) : [];
    if (list.length) map[network] = list;
  }
  return Object.keys(map).length ? map : DEFAULT_NETWORK_PREFIXES;
}

/** An Egyptian mobile as the app writes it: eleven digits starting 01. */
export function normalizeMobile(raw: string): string {
  let digits = String(raw ?? "").replace(/[^\d]/g, "");
  if (digits.startsWith("0020")) digits = digits.slice(4);
  else if (digits.startsWith("20") && digits.length === 12) digits = digits.slice(2);
  if (digits.length === 10 && digits.startsWith("1")) digits = `0${digits}`;
  return /^01\d{9}$/.test(digits) ? digits : "";
}

/** The first mobile number written in a message, if there is one. */
export function findMobile(text: string): string {
  const candidates = String(text ?? "").match(/(?:\+?20|0)?1\d{9}/g) ?? [];
  for (const candidate of candidates) {
    const normalized = normalizeMobile(candidate);
    if (normalized) return normalized;
  }
  return "";
}

/** The network a number belongs to, or "" when no known network claims it. */
export function networkForNumber(number: string, prefixes: NetworkPrefixes): string {
  const mobile = normalizeMobile(number);
  if (!mobile) return "";
  for (const [network, list] of Object.entries(prefixes)) {
    if (list.some((prefix) => mobile.startsWith(prefix))) return network;
  }
  return "";
}

export type PrefixCheck = {
  number: string;
  /** The network the number belongs to, empty when no known network claims it. */
  numberNetwork: string;
  /** The networks the answering sections run on. */
  sectionNetworks: string[];
  matches: boolean;
};

/** Compares a customer's number with the networks of the sections answering. */
export function checkNumberAgainstSections(
  text: string,
  sectionNetworks: string[],
  prefixes: NetworkPrefixes,
): PrefixCheck | null {
  const number = findMobile(text);
  if (!number) return null;
  const numberNetwork = networkForNumber(number, prefixes);
  const wanted = sectionNetworks.map((label) => label).filter(Boolean);
  // A number on any of the answering networks is fine: a number shared between
  // two sections must accept either one's numbers.
  const matches = wanted.some((label) => {
    const key = Object.keys(NETWORK_LABELS).find((item) => NETWORK_LABELS[item] === label);
    if (!key) return false;
    return (prefixes[key] ?? []).some((prefix) => number.startsWith(prefix));
  });
  return { number, numberNetwork, sectionNetworks: wanted, matches };
}

export type PrefixNoteInput = {
  check: PrefixCheck | null;
  prefixes: NetworkPrefixes;
  /** Networks that have at least one published package, so an offer is real. */
  offeredNetworks: string[];
};

/**
 * The exact words for a number that is not on the answering section's network.
 *
 * Written here rather than left to the model, because this is the one place the
 * bot refuses a customer: the question, the refusal and the way out are fixed
 * sentences the merchant has seen and approved.
 */
export function buildPrefixNote({ check, prefixes, offeredNetworks }: PrefixNoteInput): string {
  if (!check || check.matches) return "";
  const keyForLabel = (label: string) => Object.keys(NETWORK_LABELS).find((key) => NETWORK_LABELS[key] === label) ?? "";
  const label = (network: string) => NETWORK_LABELS[network] ?? network;

  const sectionLabel = check.sectionNetworks[0] ?? "";
  const sectionKey = keyForLabel(sectionLabel);
  const expected = (prefixes[sectionKey] ?? []).join(" أو ");
  if (!sectionLabel || !expected) return "";
  const written = check.number.slice(0, 3);

  const otherLabel = offeredNetworks.map(label).find((item) => item && item !== sectionLabel) ?? "";
  const otherKey = otherLabel ? keyForLabel(otherLabel) : "";
  const otherPrefix = otherKey ? (prefixes[otherKey] ?? []).join(" أو ") : "";

  const question = `الرقم ده بيبدأ ${written}، مش على شبكة ${sectionLabel}. هل الرقم اتحوّل لـ${sectionLabel}؟`;
  const refused = `الباقات دي على شبكة ${sectionLabel}، وأرقامها بتبدأ ${expected}، فمينفعش نحجز على الرقم ده.`;
  const alternative = otherLabel && otherPrefix
    ? `عندنا باقات على شبكة ${otherLabel} وأرقامها بتبدأ ${otherPrefix} لو تحب تشوفها.`
    : `لو حابب، صاحب النشاط هيتواصل معاك وتناقشه.`;

  return [
    `العميل كتب رقم ${check.number} اللي بيبدأ ${written}، والقسم اللي بيرد على شبكة ${sectionLabel} وأرقامها بتبدأ ${expected}.`,
    `لو لسه ما سألتوش: اسأله سؤال واحد قصير بالظبط كده: «${question}»`,
    "لو قال إن الرقم اتحوّل: كمّل الحجز عادي من غير أي تعليق.",
    `لو قال لأ: ابعت له الجملتين دول زي ما هما، ومتكمّلش الحجز خالص ومتسألش عن أي بيانات تانية: «${refused}» و«${alternative}»`,
  ].join("\n");
}
