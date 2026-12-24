import { describe, expect, it } from "vitest";
import {
  GREETING_VARIABLE,
  firstName,
  tidyMessage,
  PLATFORM_WHATSAPP_TEMPLATES,
  cairoGreeting,
  cairoHour,
  platformWhatsAppTemplate,
  previewTemplate,
  renderTemplate,
  sectionDisplayName,
  templateVariables,
  validateTemplateBody,
} from "./whatsapp-notify-templates";

/** Cairo is UTC+2 in December, so 10:00Z is 12:00 in Cairo. */
const cairoNoon = new Date("2026-12-22T10:00:00Z");
const cairoOneMinuteBeforeNoon = new Date("2026-12-22T09:59:00Z");
const cairoEndOfDay = new Date("2026-12-22T21:59:00Z");
const cairoMidnight = new Date("2026-12-21T22:00:00Z");

describe("greeting", () => {
  it("is resolved from the Cairo clock, not the server's", () => {
    expect(cairoHour(cairoNoon)).toBe(12);
    expect(cairoHour(cairoMidnight)).toBe(0);
  });

  it("says صباح الخير from 00:00 to 11:59", () => {
    expect(cairoGreeting(cairoMidnight)).toBe("صباح الخير");
    expect(cairoGreeting(cairoOneMinuteBeforeNoon)).toBe("صباح الخير");
  });

  it("says مساء الخير from 12:00 to 23:59", () => {
    expect(cairoGreeting(cairoNoon)).toBe("مساء الخير");
    expect(cairoGreeting(cairoEndOfDay)).toBe("مساء الخير");
  });
});

describe("template catalogue", () => {
  it("starts every default with the greeting variable", () => {
    for (const template of PLATFORM_WHATSAPP_TEMPLATES) {
      expect(template.defaultBody.startsWith("{" + GREETING_VARIABLE + "}")).toBe(true);
    }
  });

  it("names the merchant on the opening line of every template", () => {
    for (const template of PLATFORM_WHATSAPP_TEMPLATES) {
      expect(template.defaultBody.split("\n")[0]).toContain("{اسم_التاجر}");
    }
  });

  it("opens owner templates with مع حضرتك", () => {
    for (const template of PLATFORM_WHATSAPP_TEMPLATES.filter((item) => item.audience === "owner")) {
      expect(template.defaultBody.split("\n")[0]).toContain("مع حضرتك {اسم_التاجر}");
    }
  });

  it("has a template for every notification type the app can send", () => {
    const required = [
      "invoice_issued", "subscription_status", "subscription_reminder_7d", "subscription_reminder_1d", "subscription_reminder_0d", "customer_activity",
      "line_activity", "whatsapp_status", "scheduled_invoice_batch", "family_discount_expiry",
      "platform_announcement", "join_request_received", "join_approved", "join_rejected",
      "support_reply_merchant", "join_request_owner", "subscription_request_owner",
      "capacity_request_owner", "payment_proof_owner", "support_ticket_owner",
    ];
    const keys = PLATFORM_WHATSAPP_TEMPLATES.map((template) => template.key);
    for (const key of required) expect(keys).toContain(key);
  });

  it("carries no customer name or amount in any merchant template", () => {
    for (const template of PLATFORM_WHATSAPP_TEMPLATES.filter((item) => item.audience === "merchant")) {
      const variables = templateVariables(template.defaultBody);
      expect(variables).not.toContain("اسم_العميل");
      expect(variables).not.toContain("المبلغ");
      expect(template.variables).not.toContain("اسم_العميل");
      expect(template.variables).not.toContain("المبلغ");
    }
  });

  it("only uses variables it declares", () => {
    for (const template of PLATFORM_WHATSAPP_TEMPLATES) {
      const validation = validateTemplateBody(template.key, template.defaultBody);
      expect(validation.ok, template.key).toBe(true);
    }
  });

  it("lists the greeting as an allowed variable for every template", () => {
    for (const template of PLATFORM_WHATSAPP_TEMPLATES) {
      expect(validateTemplateBody(template.key, "{التحية} نص").ok).toBe(true);
    }
  });
});

describe("validation", () => {
  it("refuses an unknown variable and names it", () => {
    const result = validateTemplateBody("join_approved", "{التحية}\nمرحبًا {اسم_غير_معروف}");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.unknown).toEqual(["اسم_غير_معروف"]);
      expect(result.message).toContain("{اسم_غير_معروف}");
      expect(result.message).toContain("{التحية}");
    }
  });

  it("refuses an empty body", () => {
    expect(validateTemplateBody("join_approved", "   ").ok).toBe(false);
  });

  it("refuses a body longer than the provider allows", () => {
    expect(validateTemplateBody("join_approved", "{التحية}" + "ا".repeat(950)).ok).toBe(false);
  });

  it("accepts a body that drops the greeting", () => {
    expect(validateTemplateBody("join_approved", "تمت الموافقة على نشاطك.").ok).toBe(true);
  });
});

describe("merchant name", () => {
  it("uses the first word only", () => {
    expect(firstName("محمد أحمد كامل")).toBe("محمد");
    expect(firstName("   ")).toBe("");
    expect(firstName(null)).toBe("");
  });

  it("leaves no dangling space when the name is missing", () => {
    const text = tidyMessage("مساء الخير  ", { dropHonorific: true, greeting: "مساء الخير" });
    expect(text).toBe("مساء الخير");
    expect(text).not.toMatch(/\s$/);
  });

  it("drops an orphaned مع حضرتك when there is no name", () => {
    expect(tidyMessage("مساء الخير مع حضرتك", { dropHonorific: true, greeting: "مساء الخير" })).toBe("مساء الخير");
  });

  it("keeps the name when there is one", () => {
    expect(tidyMessage("مساء الخير مع حضرتك محمد", { dropHonorific: false, greeting: "مساء الخير" })).toBe("مساء الخير مع حضرتك محمد");
  });
});

describe("rendering", () => {
  it("replaces every placeholder it is given", () => {
    const text = renderTemplate("{التحية}\nتمت الموافقة على {اسم_النشاط}.", {
      التحية: "مساء الخير",
      اسم_النشاط: "نور نت",
    });
    expect(text).toBe("مساء الخير\nتمت الموافقة على نور نت.");
    expect(text).not.toContain("{");
  });

  it("finds the variables a body uses without duplicates", () => {
    expect(templateVariables("{التحية} {اسم_النشاط} {اسم_النشاط}")).toEqual(["التحية", "اسم_النشاط"]);
  });

  it("names the section the merchant applied to, not the business", () => {
    expect(sectionDisplayName("we")).toBe("قسم وي");
    expect(sectionDisplayName("etisalat")).toBe("قسم اتصالات");
    expect(sectionDisplayName(null)).toBe("قسم منصة Net Lite");
    expect(sectionDisplayName("something-else")).toBe("قسم منصة Net Lite");

    const approved = platformWhatsAppTemplate("join_approved");
    expect(approved.variables).toContain("القسم");
    expect(approved.defaultBody).not.toContain("اسم_النشاط");
    const approvedText = previewTemplate("join_approved", approved.defaultBody, cairoNoon);
    expect(approvedText).toContain("تمت الموافقة على طلب انضمامك إلى قسم اتصالات.");

    const rejected = platformWhatsAppTemplate("join_rejected");
    expect(rejected.variables).toEqual(expect.arrayContaining(["القسم", "السبب"]));
    expect(rejected.defaultBody).not.toContain("اسم_النشاط");
    const rejectedText = previewTemplate("join_rejected", rejected.defaultBody, cairoNoon);
    expect(rejectedText).toContain("طلب انضمامك إلى قسم اتصالات لم يتم قبوله.");
  });

  it("never names the business in a merchant-facing template", () => {
    const merchantTemplates = PLATFORM_WHATSAPP_TEMPLATES.filter((template) => template.audience === "merchant");
    expect(merchantTemplates.length).toBeGreaterThan(0);
    for (const template of merchantTemplates) {
      expect(template.variables).not.toContain("اسم_النشاط");
      expect(template.defaultBody).not.toContain("اسم_النشاط");
    }
  });

  it("names the requested section on the owner alert", () => {
    const owner = platformWhatsAppTemplate("join_request_owner");
    expect(owner.variables).toContain("القسم");
    const text = renderTemplate(owner.defaultBody, {
      التحية: "مساء الخير",
      اسم_التاجر: "محمود",
      اسم_النشاط: "نور نت",
      القسم: sectionDisplayName("we"),
      رقم_الهاتف: "01000000000",
    });
    expect(text).toContain("إلى قسم وي");
  });

  it("keeps a plain greeting when the merchant has no name", () => {
    const text = tidyMessage("مساء الخير ،", { greeting: "مساء الخير" });
    expect(text).toBe("مساء الخير");
  });

  it("renders a preview with the greeting of the moment", () => {
    const rejected = PLATFORM_WHATSAPP_TEMPLATES.find((template) => template.key === "join_rejected");
    expect(rejected).toBeTruthy();
    const text = previewTemplate("join_rejected", rejected!.defaultBody, cairoNoon);
    expect(text.startsWith("مساء الخير")).toBe(true);
    expect(text).toContain("السبب:");
  });
});
