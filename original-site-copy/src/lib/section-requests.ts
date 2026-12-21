/** The two activity sections a merchant account can hold, and the wording the request card uses. */

export type SectionKey = "we" | "etisalat";

export function sectionKeyForSlug(slug?: string | null): SectionKey {
  return typeof slug === "string" && slug.startsWith("we-") ? "we" : "etisalat";
}

export function sectionLabel(key: SectionKey): string {
  return key === "we" ? "WE" : "اتصالات";
}

/** Card title when a merchant taps the section they do not have. */
export function sectionRequestTitle(key: SectionKey): string {
  return `إرسال طلب إضافة قسم ${sectionLabel(key)} للإدارة`;
}

export function sectionRequestStatusLabel(status?: string | null): string {
  if (status === "pending") return "قيد المراجعة";
  if (status === "approved") return "تمت الموافقة";
  if (status === "rejected") return "مرفوض";
  return "";
}

/** True when this account already has a pending request for that section, so no second one is sent. */
export function hasPendingRequest(requests: { requested_section?: string | null; status?: string | null }[] | undefined | null, key: SectionKey): boolean {
  return (requests ?? []).some((request) => request.requested_section === key && request.status === "pending");
}
