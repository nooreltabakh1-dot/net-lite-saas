/**
 * Turns one stored inbound WhatsApp message into the few facts the settings
 * card shows: who sent it, when, what it said, and whether the bot answered.
 *
 * Pure on purpose: the card must never invent a state, and the mapping from a
 * stored status to a plain Arabic line is worth testing on its own.
 */

export type LastMessageRow = {
  from_number?: string | null;
  body?: string | null;
  status?: string | null;
  error?: string | null;
  reply_body?: string | null;
  created_at?: string | null;
};

export type LastMessageView = {
  /** The customer's number, digits only, as stored. */
  from: string;
  /** When it arrived, ISO string. */
  at: string;
  /** What the customer wrote, trimmed for the card. */
  body: string;
  /** True only when a reply was actually sent. */
  answered: boolean;
  /** One plain Arabic line saying what happened to it. */
  note: string;
};

const BODY_LIMIT = 400;

/** Why a message ended without an answer, in words the merchant understands. */
const FAILURE_NOTES: Record<string, string> = {
  subscription_not_allowed: "الاشتراك الحالي لا يسمح بالرد الآلي",
  gemini_key_missing: "مفتاح الذكاء الاصطناعي غير مضبوط",
  gemini_key_unreadable: "تعذر قراءة مفتاح الذكاء الاصطناعي",
  config_unreadable: "تعذر قراءة إعدادات النشاط",
  ai_failed: "تعذر توليد الرد",
  send_rejected: "رفض واتساب إرسال الرد",
  send_uncertain: "لم يتأكد إرسال الرد",
  omdaa_key_missing: "إعداد الإرسال ناقص على المنصة",
  session_unknown: "الجلسة غير معروفة",
  assignment_missing: "الرقم غير مربوط بنشاط",
  assignment_mismatch: "الرقم مربوط بنشاط آخر",
  assignment_owner_ambiguous: "الرقم مشترك بين أكثر من حساب",
  handover_unreadable: "تعذر قراءة حالة المحادثة",
  history_unreadable: "تعذر قراءة المحادثة السابقة",
  limit_unreadable: "تعذر قراءة حد الأمان",
  already_claimed: "الرد كان شغال على نفس الرسالة",
  daily_loop_breaker: "البوت وقف عند حد الأمان اليومي",
  customer_loop_breaker: "البوت وقف عند حد الأمان للعميل الواحد",
};

/**
 * A WhatsApp linked-identity id is not a phone number: it is a long internal
 * id the provider uses for chats it has not linked to a number yet. Rows written
 * before the payload fix stored one, and showing it to a merchant would look
 * like a corrupted number, so it is shown as a plain "WhatsApp number" instead.
 */
export function displaySender(value: string): string {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (!digits) return "";
  // Egyptian numbers arrive as 20xxxxxxxxxx or 0xxxxxxxxxx; anything longer
  // than a real international number is an internal id, not a phone.
  if (digits.startsWith("20") && (digits.length === 12 || digits.length === 13)) return digits;
  if (digits.startsWith("0") && digits.length === 11) return digits;
  if (digits.length >= 10 && digits.length <= 13) return digits;
  return "";
}

export function describeLastMessage(row: LastMessageRow | null | undefined): LastMessageView | null {
  if (!row) return null;
  const status = String(row.status ?? "").trim();
  const error = String(row.error ?? "").trim();
  const replied = status === "replied";
  const body = String(row.body ?? "").replace(/\s+/g, " ").trim();

  let note = "لم يردّ عليها البوت";
  if (replied) {
    note = "ردّ عليها البوت";
  } else if (status === "paused") {
    note = "سكت البوت لأنك رديت على العميل بنفسك";
  } else if (status === "received" || status === "processing") {
    note = "البوت لسه بيجهّز الرد";
  } else if (error && FAILURE_NOTES[error]) {
    note = `لم يردّ عليها البوت: ${FAILURE_NOTES[error]}`;
  } else if (status === "skipped") {
    note = "لم يردّ عليها البوت: حد الأمان";
  } else if (status === "failed") {
    note = "لم يردّ عليها البوت: تعذر إكمال الرد";
  }

  return {
    from: displaySender(String(row.from_number ?? "")),
    at: String(row.created_at ?? "").trim(),
    body: body.length > BODY_LIMIT ? `${body.slice(0, BODY_LIMIT)}…` : body,
    answered: replied,
    note,
  };
}
