import { describe, expect, it } from "vitest";
import {
  GREETING_VARIABLE,
  PLATFORM_WHATSAPP_TEMPLATES,
  cairoGreeting,
  cairoHour,
  previewTemplate,
  renderTemplate,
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
      expect(template.defaultBody.split("\n")[0]).toBe("{" + GREETING_VARIABLE + "}");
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

  it("renders a preview with the greeting of the moment", () => {
    const rejected = PLATFORM_WHATSAPP_TEMPLATES.find((template) => template.key === "join_rejected");
    expect(rejected).toBeTruthy();
    const text = previewTemplate("join_rejected", rejected!.defaultBody, cairoNoon);
    expect(text.startsWith("مساء الخير")).toBe(true);
    expect(text).toContain("السبب:");
  });
});
