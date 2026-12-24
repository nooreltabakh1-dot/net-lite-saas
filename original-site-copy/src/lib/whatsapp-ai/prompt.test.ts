import { describe, expect, it } from "vitest";
import { buildSystemPrompt, contactForCustomer, packageBlock, scrubPlatformIdentity, visiblePackages } from "./prompt";

const section = { name: "باقات وي", phone: "01012345678", payments: "فودافون كاش" };
const family = [
  { name: "العيله", type: "mobile", sizeGb: 20, minutes: 1000, price: 260, section: "باقات وي" },
  { name: "العيله", type: "mobile", sizeGb: 40, minutes: 2000, price: 400, section: "باقات وي" },
];

describe("scrubPlatformIdentity", () => {
  it("removes the platform's names and address from anything the merchant typed", () => {
    expect(scrubPlatformIdentity("باقات Net Lite")).toBe("باقات");
    expect(scrubPlatformIdentity("نت لايت وي")).toBe("وي");
    expect(scrubPlatformIdentity("net.lite1.workers.dev")).toBe("net.");
    expect(scrubPlatformIdentity("Omdaa")).toBe("");
  });
});

describe("contactForCustomer", () => {
  it("keeps the merchant's own number", () => {
    expect(contactForCustomer("01012345678")).toBe("01012345678");
  });

  it("returns nothing when the merchant set no number", () => {
    expect(contactForCustomer("")).toBe("");
    expect(contactForCustomer("  ")).toBe("");
    expect(contactForCustomer("123")).toBe("");
  });
});

describe("buildSystemPrompt", () => {
  it("prints package facts and no empty field", () => {
    const prompt = buildSystemPrompt({
      sections: [section],
      packages: [{ name: "راوتر", type: "mobile", sizeGb: 0, minutes: 0, price: 350, section: "باقات وي" }],
    });
    expect(prompt).toContain("• بدون دقايق · 💰 350 جنيه");
    expect(prompt).not.toContain("0 دقيقة");
    expect(prompt).not.toContain("0 جيجا");
  });

  it("omits a section fact the merchant left empty", () => {
    const prompt = buildSystemPrompt({
      sections: [{ name: "باقات اتصالات", phone: "", payments: "" }],
      packages: family,
    });
    expect(prompt).toContain("قسم باقات اتصالات");
    expect(prompt).not.toContain("رقم التواصل غير متاح");
    expect(prompt).not.toContain("غير محددة");
  });

  it("tells the model there is no number when the merchant set none", () => {
    const prompt = buildSystemPrompt({ sections: [{ name: "وي", phone: "", payments: "" }], packages: family });
    expect(prompt).toContain("مفيش رقم تواصل للنشاط");
    expect(prompt).not.toMatch(/\d{8,}/);
  });

  it("passes the merchant's own number and forbids any other", () => {
    const prompt = buildSystemPrompt({ sections: [section], packages: family });
    expect(prompt).toContain("01012345678");
    expect(prompt).toContain("متدّيش أي رقم تاني");
  });

  it("never carries the platform's identity into the prompt", () => {
    const prompt = buildSystemPrompt({
      sections: [{ name: "Net Lite", phone: "01012345678", payments: "نت لايت" }],
      packages: family,
    });
    expect(prompt.toLowerCase()).not.toContain("net lite");
    expect(prompt).not.toContain("نت لايت");
    expect(prompt).toContain("متذكرش أي منصة");
  });

  it("says plainly when there are no packages instead of inventing any", () => {
    const prompt = buildSystemPrompt({ sections: [section], packages: [] });
    expect(prompt).toContain("لا توجد باقات مسجلة");
  });
});

describe("packages never cross sections", () => {
  const we = { name: "باقة وي", type: "mobile", sizeGb: 20, minutes: 1000, price: 260, section: "WE", renewal: "تجديد يوم 15 من كل شهر" };
  const family = { name: "باقة العيله", type: "mobile", sizeGb: 20, minutes: 0, price: 260, section: "باقة العيله", renewal: "تجديد يوم 15 من كل شهر" };

  it("puts each package under a heading that names its section and its day", () => {
    const block = packageBlock([we, family]).join("\n");
    // Two headings is four marks if each carried a calendar, so the calendar
    // marks go and the network marks stay.
    expect(block).toContain("📶 *WE* — تجديد يوم 15 من كل شهر\n• 20 جيجا · 1000 دقيقة · 260 جنيه");
    expect(block).toContain("📶 *باقة العيله* — تجديد يوم 15 من كل شهر\n• 20 جيجا · بدون دقايق · 260 جنيه");
    const weBlock = block.slice(block.indexOf("WE"), block.indexOf("باقة العيله"));
    expect(weBlock).not.toContain("بدون دقايق");
  });

  it("gives a section with two renewal days two headings", () => {
    const block = packageBlock([
      { name: "باقة", type: "mobile", sizeGb: 20, minutes: 500, price: 260, section: "اتصالات", renewal: "تجديد يوم 15 من كل شهر" },
      { name: "باقة", type: "mobile", sizeGb: 40, minutes: 1000, price: 400, section: "اتصالات", renewal: "تجديد يوم 1 من كل شهر" },
    ]);
    expect(block[0]).toBe("📶 *اتصالات* — تجديد يوم 15 من كل شهر");
    expect(block[2]).toBe("📶 *اتصالات* — تجديد يوم 1 من كل شهر");
  });

  it("answers a one-word package question with the list instead of a handoff", () => {
    const prompt = buildSystemPrompt({
      sections: [{ name: "باقة العيله", phone: "", payments: "" }],
      packages: visiblePackages([{ name: "العيله", type: "mobile", size_gb: 20, minutes: 0, price: 260, is_active: true, is_public: true }]),
    });
    expect(prompt).toContain("ايه الباقة؟");
    expect(prompt).toContain("متحوّلش السؤال لصاحب النشاط");
  });

  it("asks for everyday Egyptian Arabic instead of canned replies", () => {
    const prompt = buildSystemPrompt({ sections: [{ name: "باقة العيله", phone: "", payments: "" }], packages: [] });
    expect(prompt).toContain("اتكلم مصري عادي");
    expect(prompt).toContain("الكلام ياخد ويدي");
    expect(prompt).toContain("من غير رسمية زيادة");
  });

  it("answers a greeting as a greeting and leaves the door open", () => {
    const prompt = buildSystemPrompt({ sections: [{ name: "باقة العيله", phone: "", payments: "" }], packages: [] });
    expect(prompt).toContain("السلام عليكم");
    expect(prompt).toContain("رد التحية بجملة قصيرة");
  });

  it("explains the business from the published facts, never from invention", () => {
    const withPackages = buildSystemPrompt({
      sections: [
        { name: "باقة العيله", phone: "", payments: "", network: "اتصالات" },
        { name: "قسم وي", phone: "", payments: "", network: "WE" },
      ],
      packages: visiblePackages([
        { name: "العيله", type: "mobile", size_gb: 20, minutes: 0, price: 260, is_active: true, is_public: true },
        { name: "راوتر هوائي", type: "air", size_gb: 225, minutes: 0, price: 550, is_active: true, is_public: true },
      ]),
      renewal: "تجديد يوم 1 من كل شهر",
    });
    expect(withPackages).toContain("النشاط بيقدّم إيه");
    expect(withPackages).toContain("باقات إنترنت شهرية");
    expect(withPackages).toContain("باقات الموبايل بتيجي بجيجا ودقايق بسعر شهري");
    expect(withPackages).toContain("باقات Air راوتر لاسلكي للبيت");
    expect(withPackages).toContain("والتجديد يوم كذا");
    expect(withPackages).toContain("سمّي الشبكة زي ما هي مكتوبة");
    expect(withPackages).toContain("الشبكات اللي بيخدمها النشاط: اتصالات، WE");
    expect(withPackages).toContain("شبكة WE");
    expect(withPackages).toContain("من غير ما يبقى إعلان");
    const without = buildSystemPrompt({ sections: [{ name: "باقة العيله", phone: "", payments: "" }], packages: [] });
    expect(without).toContain("متقولش إن فيه باقات");
  });

  it("tells the model not to move a package to another section", () => {
    const prompt = buildSystemPrompt({ sections: [{ name: "WE", phone: "", payments: "" }, { name: "باقة العيله", phone: "", payments: "" }], packages: [we, family] });
    expect(prompt).toContain("متحطش باقة تحت قسم تاني");
  });

  it("drops a package the merchant hid or retired", () => {
    const rows = [
      { name: "ظاهرة", type: "mobile", size_gb: 20, minutes: 100, price: 200, is_active: true, is_public: true, section: "WE" },
      { name: "مخفية", type: "mobile", size_gb: 20, minutes: 100, price: 200, is_active: true, is_public: false, section: "WE" },
      { name: "متوقفة", type: "mobile", size_gb: 20, minutes: 100, price: 200, is_active: false, is_public: true, section: "WE" },
    ];
    const kept = visiblePackages(rows);
    expect(kept.map((item) => item.name)).toEqual(["ظاهرة"]);
  });

  it("still names the section and the day when there is only one group", () => {
    const block = packageBlock([we]).join("\n");
    expect(block).toBe("📶 *WE* — 📅 تجديد يوم 15 من كل شهر\n• 20 جيجا · 1000 دقيقة · 💰 260 جنيه");
  });
});

describe("the renewal day", () => {
  it("sits in the heading, not on every package line", () => {
    const block = packageBlock(
      [
        { name: "العيله", type: "mobile", sizeGb: 20, minutes: 1000, price: 260, section: "WE" },
        { name: "العيله", type: "mobile", sizeGb: 40, minutes: 2000, price: 400, section: "WE" },
      ],
      "تجديد يوم 15 من كل شهر",
    );
    expect(block).toEqual([
      "📶 *WE* — 📅 تجديد يوم 15 من كل شهر",
      "• 20 جيجا · 1000 دقيقة · 260 جنيه",
      "• 40 جيجا · 2000 دقيقة · 400 جنيه",
    ]);
  });

  it("says nothing about renewal when there is no day to print", () => {
    const block = packageBlock([{ name: "باقة", type: "mobile", sizeGb: 20, minutes: 0, price: 260, section: "WE" }]);
    expect(block).toEqual(["📶 *WE*", "• 20 جيجا · بدون دقايق · 💰 260 جنيه"]);
  });
});

describe("the emoji budget", () => {
  it("keeps three marks at most, and drops them rather than breaking the rule", () => {
    const one = packageBlock([{ name: "هوم", type: "air", sizeGb: 100, minutes: 0, price: 500, section: "WE" }], "تجديد يوم 1 من كل شهر");
    expect(one.join("\n")).toBe("📶 *WE* — 📅 تجديد يوم 1 من كل شهر\n• 100 جيجا · 💰 500 جنيه · راوتر Air");

    const four = packageBlock([
      { name: "أ", type: "mobile", sizeGb: 10, minutes: 0, price: 100, section: "قسم ١" },
      { name: "ب", type: "mobile", sizeGb: 10, minutes: 0, price: 100, section: "قسم ٢" },
      { name: "ج", type: "mobile", sizeGb: 10, minutes: 0, price: 100, section: "قسم ٣" },
      { name: "د", type: "mobile", sizeGb: 10, minutes: 0, price: 100, section: "قسم ٤" },
    ]);
    expect(four.join("\n")).not.toContain("📶");
    expect(four.join("\n")).not.toContain("📅");
    expect(four[0]).toBe("*قسم ١*");
  });
});

describe("the heading names the network, nothing else", () => {
  it("drops the merchant's own section name even when it is a platform name", () => {
    const block = packageBlock(
      [{ name: "العيله", type: "mobile", sizeGb: 20, minutes: 0, price: 260, section: "نت لايت~Net Lite", network: "اتصالات" }],
      "تجديد يوم 1 من كل شهر",
    );
    expect(block[0]).toBe("📶 *اتصالات* — 📅 تجديد يوم 1 من كل شهر");
    expect(block.join("\n")).not.toContain("نت لايت");
  });
});

// Restored after the stage34 patch dropped them: the rules they guard are all
// still in the prompt, so the tests stay. The WE label is "وي" now, matching
// the public price list.
describe("the rules the bot answers by", () => {
  it("answers a one-word package question with the list instead of a handoff", () => {
    const prompt = buildSystemPrompt({
      sections: [{ name: "باقة العيله", phone: "", payments: "" }],
      packages: visiblePackages([{ name: "العيله", type: "mobile", sizeGb: 20, minutes: 0, price: 260, is_active: true, is_public: true }]),
    });
    expect(prompt).toContain("ايه الباقة؟");
    expect(prompt).toContain("متحوّلش السؤال لصاحب النشاط");
  });

  it("asks for everyday Egyptian Arabic instead of canned replies", () => {
    const prompt = buildSystemPrompt({ sections: [{ name: "باقة العيله", phone: "", payments: "" }], packages: [] });
    expect(prompt).toContain("اتكلم مصري عادي");
    expect(prompt).toContain("الكلام ياخد ويدي");
    expect(prompt).toContain("من غير رسمية زيادة");
  });

  it("answers a greeting as a greeting and leaves the door open", () => {
    const prompt = buildSystemPrompt({ sections: [{ name: "باقة العيله", phone: "", payments: "" }], packages: [] });
    expect(prompt).toContain("السلام عليكم");
    expect(prompt).toContain("رد التحية بجملة قصيرة");
  });

  it("explains the business from the published facts, never from invention", () => {
    const withPackages = buildSystemPrompt({
      sections: [
        { name: "باقة العيله", phone: "", payments: "", network: "اتصالات" },
        { name: "قسم وي", phone: "", payments: "", network: "وي" },
      ],
      packages: visiblePackages([
        { name: "العيله", type: "mobile", sizeGb: 20, minutes: 0, price: 260, is_active: true, is_public: true },
        { name: "راوتر هوائي", type: "air", sizeGb: 225, minutes: 0, price: 550, is_active: true, is_public: true },
      ]),
      renewal: "تجديد يوم 1 من كل شهر",
    });
    expect(withPackages).toContain("النشاط بيقدّم إيه");
    expect(withPackages).toContain("باقات إنترنت شهرية");
    expect(withPackages).toContain("باقات الموبايل بتيجي بجيجا ودقايق بسعر شهري");
    expect(withPackages).toContain("باقات Air راوتر لاسلكي للبيت");
    expect(withPackages).toContain("والتجديد يوم كذا");
    expect(withPackages).toContain("سمّي الشبكة زي ما هي مكتوبة");
    expect(withPackages).toContain("الشبكات اللي بيخدمها النشاط: اتصالات، وي");
    expect(withPackages).toContain("شبكة وي");
    expect(withPackages).toContain("من غير ما يبقى إعلان");
    const without = buildSystemPrompt({ sections: [{ name: "باقة العيله", phone: "", payments: "" }], packages: [] });
    expect(without).toContain("متقولش إن فيه باقات");
  });
});

describe("taking a booking", () => {
  const withPackages = buildSystemPrompt({
    sections: [{ name: "قسم", phone: "", payments: "", network: "اتصالات" }],
    packages: visiblePackages([
      { name: "العيله", type: "mobile", size_gb: 20, minutes: 0, price: 260, is_active: true, is_public: true },
    ]),
    renewal: "تجديد يوم 1 من كل شهر",
  });

  it("asks for all four details in one numbered message", () => {
    expect(withPackages).toContain("رسالة واحدة فيها سطر قصير");
    expect(withPackages).toContain("1. الباقة اللي حابب تحجزها");
    expect(withPackages).toContain("2. الاسم ثنائي");
    expect(withPackages).toContain("4. الرقم اللي عايز تفعّل عليه الباقة");
    expect(withPackages).toContain("عشان أأكد معاك الحجز المبدئي");
  });

  it("takes whatever arrived and asks only for what is missing", () => {
    expect(withPackages).toContain("خد اللي وصلك زي ما هو");
    expect(withPackages).toContain("اسأل عن الناقص بس في سطر واحد");
    expect(withPackages).toContain("لو الاسم مش اسمين");
    expect(withPackages).toContain("١١ رقم ويبدأ بـ ٠١");
    expect(withPackages).toContain("مكمّلش للحجز غير لما ييجي صح");
  });

  it("shows a summary and never claims the subscription is active", () => {
    expect(withPackages).toContain("تمام، *كده ده الحجز المبدئي*");
    expect(withPackages).toContain("👤 الاسم: {الاسم}");
    expect(withPackages).toContain("📅 التجديد: {يوم التجديد}");
    expect(withPackages).toContain("سيتم مراجعة الحجز من قبل خدمة العملاء، وهيتم تأكيد الحجز معاك هنا");
    expect(withPackages).toContain("📞 التفعيل: {رقم التفعيل}");
    expect(withPackages).toContain("متقولش إن الاشتراك اتفعّل");
    expect(withPackages).toContain("متسجّلش أي حاجة");
    expect(withPackages).toContain("في سطر 📦 الباقة اكتب اسم الباقة وسعتها والدقايق بس من غير سعر");
  });

  it("says nothing about bookings when the merchant has no packages", () => {
    const none = buildSystemPrompt({ sections: [{ name: "قسم", phone: "", payments: "", network: "WE" }], packages: [] });
    expect(none).not.toContain("الحجز المبدئي");
  });
});
