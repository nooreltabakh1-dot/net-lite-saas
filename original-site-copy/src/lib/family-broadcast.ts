import { normalizeEgyptPhone } from "./rules";

/** One customer line inside a family line, as read from the customers + subscriptions tables. */
export interface FamilyBroadcastCandidate {
  customerId: string;
  name: string;
  phone: string;
  customerStatus: string;
  lineStatus: string;
}

export interface FamilyBroadcastRecipient {
  customerId: string;
  name: string;
  phone: string;
}

export type FamilyBroadcastSkipReason = "archived" | "inactive_line" | "no_number" | "invalid_number";

export interface FamilyBroadcastSkipped {
  name: string;
  reason: FamilyBroadcastSkipReason;
}

export interface FamilyBroadcastSelection {
  recipients: FamilyBroadcastRecipient[];
  skipped: FamilyBroadcastSkipped[];
  duplicates: number;
}

/**
 * Decides who receives a message sent to a whole family line: every active customer
 * on an active line of that family, one message per WhatsApp number.
 * Customers without a usable number are reported instead of being dropped silently.
 */
export function selectFamilyBroadcastRecipients(candidates: FamilyBroadcastCandidate[]): FamilyBroadcastSelection {
  const recipients: FamilyBroadcastRecipient[] = [];
  const skipped: FamilyBroadcastSkipped[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  for (const candidate of candidates) {
    const name = candidate.name.trim() || "بدون اسم";
    if (candidate.customerStatus === "archived") {
      skipped.push({ name, reason: "archived" });
      continue;
    }
    if (candidate.lineStatus !== "active") {
      skipped.push({ name, reason: "inactive_line" });
      continue;
    }
    if (!candidate.phone.trim()) {
      skipped.push({ name, reason: "no_number" });
      continue;
    }
    const phone = normalizeEgyptPhone(candidate.phone);
    if (!/^\d{10,15}$/.test(phone)) {
      skipped.push({ name, reason: "invalid_number" });
      continue;
    }
    if (seen.has(phone)) {
      duplicates += 1;
      continue;
    }
    seen.add(phone);
    recipients.push({ customerId: candidate.customerId, name, phone });
  }
  return { recipients, skipped, duplicates };
}

/** Arabic label for a recipient that was left out of the broadcast. */
export function skipReasonLabel(reason: FamilyBroadcastSkipReason): string {
  switch (reason) {
    case "archived":
      return "عميل مؤرشف";
    case "inactive_line":
      return "الخط موقوف";
    case "no_number":
      return "بلا رقم واتساب";
    default:
      return "رقم غير صالح";
  }
}
