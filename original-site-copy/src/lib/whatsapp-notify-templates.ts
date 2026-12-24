/**
 * Platform WhatsApp notification templates.
 *
 * Pure, dependency-free rules shared by the server dispatcher, the owner
 * settings page and the unit tests: the template catalogue, the greeting
 * resolved at send time in Cairo, variable validation and rendering.
 *
 * Nothing here reads the database or the clock of its own accord; callers pass
 * the moment they are sending at, so the greeting is always resolved at send
 * time and never stored.
 */
import { fillTemplate } from "./rules";

export type PlatformWhatsAppTemplateKey =
  | "join_request_received"
  | "join_request_owner"
  | "join_approved"
  | "join_rejected"
  | "invoice_issued"
  | "support_ticket_owner"
  | "support_reply_merchant"
  | "subscription_status"
  | "subscription_reminder_7d"
  | "subscription_reminder_1d"
  | "subscription_reminder_0d"
  | "subscription_request_owner"
  | "capacity_request_owner"
  | "payment_proof_owner"
  | "customer_activity"
  | "line_activity"
  | "whatsapp_status"
  | "scheduled_invoice_batch"
  | "family_discount_expiry"
  | "platform_announcement";

export type PlatformWhatsAppAudience = "merchant" | "owner";

export type PlatformWhatsAppTemplateDefinition = {
  key: PlatformWhatsAppTemplateKey;
  title: string;
  /** Who receives this message. */
  audience: PlatformWhatsAppAudience;
  /** One line shown under the title in the owner settings page. */
  description: string;
  /** Variables this template may use, besides the greeting. */
  variables: readonly string[];
  defaultBody: string;
};

/** The greeting variable is available to every template and resolved at send time. */
export const GREETING_VARIABLE = "التحية";

/** The merchant's name on the opening line: first word only, never a placeholder. */
export const MERCHANT_NAME_VARIABLE = "اسم_التاجر";

/** First word of a name, so "محمد أحمد كامل" opens as "محمد". */
export function firstName(value: string | null | undefined): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return "";
  return text.split(/\s+/)[0] ?? "";
}

export const PLATFORM_WHATSAPP_TEMPLATES: readonly PlatformWhatsAppTemplateDefinition[] = [
  {
    key: "join_request_received",
    title: "طلب انضمام وصل للتاجر",
    audience: "merchant",
    description: "تصل للتاجر على رقمه بعد إرسال طلب الانضمام.",
    variables: ["القسم"],
    defaultBody: [
      "{التحية} {اسم_التاجر}",
      "وصلنا طلب انضمامك إلى {القسم} في منصة Net Lite.",
      "هنراجعه ونجهز حسابك، وهيوصلك تأكيد على الواتساب ده أول ما يتم.",
      "— Net Lite",
    ].join("\n"),
  },
  {
    key: "join_request_owner",
    title: "طلب انضمام جديد للمالك",
    audience: "owner",
    description: "تنبيه لمالك المنصة عند وصول طلب انضمام تاجر جديد.",
    variables: ["اسم_النشاط", "القسم", "رقم_الهاتف"],
    defaultBody: [
      "{التحية} مع حضرتك {اسم_التاجر}",
      "وصل طلب انضمام تاجر جديد إلى {القسم}: {اسم_النشاط}",
      "رقم الهاتف: {رقم_الهاتف}",
      "راجعه من لوحة المنصة.",
      "— Net Lite",
    ].join("\n"),
  },
  {
    key: "join_approved",
    title: "الموافقة على طلب الانضمام",
    audience: "merchant",
    description: "تصل للتاجر بعد الموافقة على طلبه وإنشاء حسابه.",
    variables: ["القسم"],
    defaultBody: [
      "{التحية} {اسم_التاجر}،",
      "تمت الموافقة على طلب انضمامك إلى {القسم}.",
      "وصلك رابط تفعيل على بريدك الإلكتروني، فعّله وابدأ.",
      "— Net Lite",
    ].join("\n"),
  },
  {
    key: "join_rejected",
    title: "رفض طلب الانضمام",
    audience: "merchant",
    description: "تصل للتاجر عند رفض الطلب، ويظهر سبب الرفض إن كتبه المالك.",
    variables: ["القسم", "السبب"],
    defaultBody: [
      "{التحية} {اسم_التاجر}،",
      "نأسف، طلب انضمامك إلى {القسم} لم يتم قبوله.",
      "السبب: {السبب}",
      "— Net Lite",
    ].join("\n"),
  },
  {
    key: "invoice_issued",
    title: "إصدار فاتورة جديدة",
    audience: "merchant",
    description: "تصل لصاحب النشاط عند إصدار فاتورة جديدة. لا تحمل أي بيانات عن عملائه أو مبالغهم.",
    variables: [],
    defaultBody: [
      "{التحية} {اسم_التاجر}، تم إصدار فاتورة جديدة. افتح Net Lite لمراجعتها.",
    ].join("\n"),
  },
  {
    key: "support_ticket_owner",
    title: "بلاغ مشكلة جديد للمالك",
    audience: "owner",
    description: "تنبيه لمالك المنصة عند وصول بلاغ من تاجر.",
    variables: ["اسم_النشاط", "مكان_المشكلة"],
    defaultBody: [
      "{التحية} مع حضرتك {اسم_التاجر}",
      "وصل بلاغ مشكلة جديد من نشاط «{اسم_النشاط}».",
      "مكان المشكلة: {مكان_المشكلة}",
      "— Net Lite",
    ].join("\n"),
  },
  {
    key: "support_reply_merchant",
    title: "تحديث بلاغ التاجر",
    audience: "merchant",
    description: "تصل للتاجر عند تغيير حالة بلاغه (قيد المراجعة أو تم الحل).",
    variables: ["الحالة"],
    defaultBody: [
      "{التحية} {اسم_التاجر}",
      "تحديث بخصوص بلاغك في Net Lite: {الحالة}.",
      "— Net Lite",
    ].join("\n"),
  },
  {
    key: "subscription_status",
    title: "حالة الاشتراك",
    audience: "merchant",
    description: "تصل عند الموافقة أو الرفض على طلب اشتراك أو قسم. لا تحمل مبالغ.",
    variables: [],
    defaultBody: ["{التحية} {اسم_التاجر}، تم تحديث حالة اشتراكك. افتح Net Lite لمراجعة التفاصيل."].join("\n"),
  },
  {
    key: "subscription_reminder_7d",
    title: "تذكير الاشتراك: باقي 7 أيام",
    audience: "merchant",
    description: "تصل لصاحب النشاط قبل انتهاء اشتراكه بسبعة أيام.",
    variables: [],
    defaultBody: ["{التحية} {اسم_التاجر}، باقي 7 أيام على انتهاء اشتراك نشاطك. جدّده من قسم الاشتراك قبل ما التعديلات تتوقف."].join("\n"),
  },
  {
    key: "subscription_reminder_1d",
    title: "تذكير الاشتراك: قبل الانتهاء بيوم",
    audience: "merchant",
    description: "تصل لصاحب النشاط في اليوم اللي قبل انتهاء اشتراكه.",
    variables: [],
    defaultBody: ["{التحية} {اسم_التاجر}، اشتراك نشاطك ينتهي بكرة. جدّده من قسم الاشتراك قبل ما التعديلات تتوقف."].join("\n"),
  },
  {
    key: "subscription_reminder_0d",
    title: "تذكير الاشتراك: يوم الانتهاء",
    audience: "merchant",
    description: "تصل لصاحب النشاط في يوم انتهاء اشتراكه.",
    variables: [],
    defaultBody: ["{التحية} {اسم_التاجر}، اشتراك نشاطك ينتهي النهارده. جدّده من قسم الاشتراك قبل ما التعديلات تتوقف."].join("\n"),
  },
  {
    key: "subscription_request_owner",
    title: "طلب اشتراك أو تجديد للمالك",
    audience: "owner",
    description: "تنبيه لمالك المنصة عند وصول طلب اشتراك أو تجديد من تاجر.",
    variables: ["اسم_النشاط"],
    defaultBody: [
      "{التحية} مع حضرتك {اسم_التاجر}",
      "وصل طلب اشتراك أو تجديد من نشاط «{اسم_النشاط}».",
      "راجعه من لوحة المنصة.",
      "— Net Lite",
    ].join("\n"),
  },
  {
    key: "capacity_request_owner",
    title: "طلب زيادة سعة للمالك",
    audience: "owner",
    description: "تنبيه لمالك المنصة عند طلب تاجر زيادة حد العملاء.",
    variables: ["اسم_النشاط"],
    defaultBody: [
      "{التحية} مع حضرتك {اسم_التاجر}",
      "طلب نشاط «{اسم_النشاط}» زيادة سعة العملاء.",
      "راجعه من لوحة المنصة.",
      "— Net Lite",
    ].join("\n"),
  },
  {
    key: "payment_proof_owner",
    title: "إثبات دفع جديد للمالك",
    audience: "owner",
    description: "تنبيه لمالك المنصة عند إرفاق تاجر إثبات تحويل مع طلب.",
    variables: ["اسم_النشاط"],
    defaultBody: [
      "{التحية} مع حضرتك {اسم_التاجر}",
      "أرفق نشاط «{اسم_النشاط}» إثبات تحويل جديد مع طلبه.",
      "راجعه من لوحة المنصة.",
      "— Net Lite",
    ].join("\n"),
  },
  {
    key: "customer_activity",
    title: "عميل جديد",
    audience: "merchant",
    description: "تصل عند إضافة عميل جديد. لا تحمل اسم العميل ولا بياناته.",
    variables: [],
    defaultBody: ["{التحية} {اسم_التاجر}، تمت إضافة عميل جديد. افتح Net Lite للمتابعة."].join("\n"),
  },
  {
    key: "line_activity",
    title: "خط جديد",
    audience: "merchant",
    description: "تصل عند إضافة خط جديد. لا تحمل اسم العميل ولا بياناته.",
    variables: [],
    defaultBody: ["{التحية} {اسم_التاجر}، تمت إضافة خط جديد. افتح Net Lite للمتابعة."].join("\n"),
  },
  {
    key: "whatsapp_status",
    title: "تعذر إرسال واتساب",
    audience: "merchant",
    description: "تنبيه لصاحب النشاط عندما يفشل إرسال واتساب من حسابه.",
    variables: [],
    defaultBody: ["{التحية} {اسم_التاجر}، تعذر إرسال رسالة واتساب من حسابك. افتح Net Lite للمراجعة."].join("\n"),
  },
  {
    key: "scheduled_invoice_batch",
    title: "فواتير التجديد المجدولة",
    audience: "merchant",
    description: "تصل عند إصدار فواتير التجديد في موعدها. لا تحمل أعدادًا ولا مبالغ.",
    variables: [],
    defaultBody: ["{التحية} {اسم_التاجر}، تم إصدار فواتير التجديد المجدولة. افتح Net Lite لمراجعتها."].join("\n"),
  },
  {
    key: "family_discount_expiry",
    title: "انتهاء خصم خط العائلة",
    audience: "merchant",
    description: "تصل قبل انتهاء خصم خط العائلة. لا تحمل أسماء عملاء.",
    variables: [],
    defaultBody: ["{التحية} {اسم_التاجر}، اقترب موعد انتهاء خصم خط العائلة. افتح Net Lite للمتابعة."].join("\n"),
  },
  {
    key: "platform_announcement",
    title: "رسالة من إدارة المنصة",
    audience: "merchant",
    description: "تصل عندما ترسل إدارة المنصة رسالة للتجار.",
    variables: ["نص_الرسالة"],
    defaultBody: [
      "{التحية} {اسم_التاجر}، رسالة من إدارة Net Lite:",
      "{نص_الرسالة}",
    ].join("\n"),
  },
] as const;

export const PLATFORM_WHATSAPP_TEMPLATE_KEYS: readonly PlatformWhatsAppTemplateKey[] =
  PLATFORM_WHATSAPP_TEMPLATES.map((template) => template.key);

export function isPlatformWhatsAppTemplateKey(value: unknown): value is PlatformWhatsAppTemplateKey {
  return typeof value === "string" && PLATFORM_WHATSAPP_TEMPLATE_KEYS.includes(value as PlatformWhatsAppTemplateKey);
}

export function platformWhatsAppTemplate(key: PlatformWhatsAppTemplateKey): PlatformWhatsAppTemplateDefinition {
  const found = PLATFORM_WHATSAPP_TEMPLATES.find((template) => template.key === key);
  if (!found) throw new Error("نوع رسالة غير معروف: " + String(key));
  return found;
}

/** Cairo hour 0-23 for the given moment. */
export function cairoHour(now: Date = new Date()): number {
  const formatted = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo",
    hour: "2-digit",
    hour12: false,
  }).format(now);
  const hour = Number(formatted.replace(/[^\d]/g, ""));
  return Number.isFinite(hour) ? hour % 24 : 0;
}

/**
 * Greeting for the moment the message is sent, in Cairo time:
 * صباح الخير from 00:00 to 11:59 and مساء الخير from 12:00 to 23:59.
 */
export function cairoGreeting(now: Date = new Date()): string {
  return cairoHour(now) < 12 ? "صباح الخير" : "مساء الخير";
}

/** Every {variable} used in a template body, in order, without duplicates. */
export function templateVariables(body: string): string[] {
  const found: string[] = [];
  for (const match of body.matchAll(/\{([^{}]+)\}/g)) {
    const name = (match[1] ?? "").trim();
    if (name && !found.includes(name)) found.push(name);
  }
  return found;
}

export type TemplateValidation =
  | { ok: true }
  | { ok: false; message: string; unknown: string[] };

/**
 * Rejects an unknown variable instead of shipping a message with a raw
 * {placeholder} in it. Empty bodies and bodies over the provider limit are
 * rejected too.
 */
export function validateTemplateBody(key: PlatformWhatsAppTemplateKey, body: string): TemplateValidation {
  const definition = platformWhatsAppTemplate(key);
  const text = typeof body === "string" ? body.trim() : "";
  if (!text) return { ok: false, message: "نص الرسالة لا يمكن أن يكون فارغًا.", unknown: [] };
  if (text.length > 900) {
    return { ok: false, message: "نص الرسالة أطول من المسموح (900 حرف كحد أقصى).", unknown: [] };
  }
  const allowed = [GREETING_VARIABLE, MERCHANT_NAME_VARIABLE, ...definition.variables];
  const unknown = templateVariables(text).filter((name) => !allowed.includes(name));
  if (unknown.length) {
    return {
      ok: false,
      unknown,
      message:
        "متغير غير معروف: " + unknown.map((name) => "{" + name + "}").join("، ") +
        ". المتغيرات المسموحة: " + allowed.map((name) => "{" + name + "}").join("، ") + ".",
    };
  }
  return { ok: true };
}

/** Renders a template with the values of this send. Unknown names are left as they are. */
export function renderTemplate(body: string, variables: Record<string, string | number>): string {
  return fillTemplate(body, variables).trim();
}

/** Sample values used only by the preview in the owner settings page. */
/** The section name exactly as the merchant picked it when applying. */
export function sectionDisplayName(section: string | null | undefined): string {
  const key = String(section ?? "").trim().toLowerCase();
  if (key === "we") return "قسم وي";
  if (key === "etisalat") return "قسم اتصالات";
  return "قسم منصة Net Lite";
}

export const PLATFORM_WHATSAPP_PREVIEW_VALUES: Record<string, string> = {
  اسم_التاجر: "محمد",
  اسم_النشاط: "نور نت",
  القسم: "قسم اتصالات",
  رقم_الهاتف: "01000000000",
  السبب: "بيانات النشاط غير مكتملة",
  مكان_المشكلة: "قسم العملاء ← إضافة عميل جديد",
  الحالة: "قيد المراجعة",
};

/**
 * Cleans a rendered message: one space where a value was empty, no trailing
 * spaces, and no orphaned "مع حضرتك" when the merchant has no name.
 */
export function tidyMessage(text: string, options: { dropHonorific?: boolean; greeting?: string } = {}): string {
  const greeting = options.greeting ?? "";
  return text
    .split("\n")
    .map((line) => {
      let cleaned = line.replace(/[ \t]{2,}/g, " ").trim();
      if (options.dropHonorific && greeting && cleaned.startsWith(greeting)) {
        cleaned = cleaned.replace(/\s*مع حضرتك\s*$/u, "").trim();
      }
      if (greeting && cleaned.startsWith(greeting)) {
        // "مساء الخير ،" with no name left must read as a plain greeting.
        const rest = cleaned.slice(greeting.length).replace(/^[\s،]+/u, "").replace(/^[\s،]+$/u, "");
        if (!rest) cleaned = greeting;
      }
      return cleaned;
    })
    .join("\n")
    .trim();
}

export function previewTemplate(key: PlatformWhatsAppTemplateKey, body: string, now: Date = new Date()): string {
  return renderTemplate(body, {
    ...PLATFORM_WHATSAPP_PREVIEW_VALUES,
    [GREETING_VARIABLE]: cairoGreeting(now),
  });
}
