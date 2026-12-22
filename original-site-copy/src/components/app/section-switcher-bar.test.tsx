import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SectionSwitcherBar } from "./section-switcher-bar";

const sections = [
  { id: "etisalat-1", brand: "etisalat" as const, label: "قسم اتصالات" },
  { id: "we-1", brand: "we" as const, label: "قسم وي" },
];

describe("SectionSwitcherBar", () => {
  it("lists the merchant's sections by their section names", () => {
    render(<SectionSwitcherBar sections={sections} value="etisalat-1" onChange={vi.fn()} />);
    expect(screen.getByRole("tab", { name: /قسم اتصالات/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /قسم وي/ })).toBeTruthy();
  });

  it("marks the section the owner is looking at", () => {
    render(<SectionSwitcherBar sections={sections} value="we-1" onChange={vi.fn()} />);
    expect(screen.getByRole("tab", { name: /قسم وي/ }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: /قسم اتصالات/ }).getAttribute("aria-selected")).toBe("false");
  });

  it("reports the pressed section so the page can load its data", () => {
    const onChange = vi.fn();
    render(<SectionSwitcherBar sections={sections} value="etisalat-1" onChange={onChange} />);
    fireEvent.click(screen.getByRole("tab", { name: /قسم وي/ }));
    expect(onChange).toHaveBeenCalledWith("we-1");
  });

  it("shows each section's WhatsApp state on the tab itself", () => {
    render(
      <SectionSwitcherBar
        sections={[
          { id: "etisalat-1", brand: "etisalat", label: "قسم اتصالات", whatsappConnected: true },
          { id: "we-1", brand: "we", label: "قسم وي", whatsappConnected: false },
        ]}
        value="etisalat-1"
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("واتساب متصل")).toBeTruthy();
    expect(screen.getByLabelText("واتساب غير متصل")).toBeTruthy();
  });

  it("uses the same brand logo the merchant's own switcher shows", () => {
    render(<SectionSwitcherBar sections={sections} value="we-1" onChange={vi.fn()} />);
    expect(screen.getByAltText("شعار WE")).toBeTruthy();
    expect(screen.getByAltText("شعار اتصالات")).toBeTruthy();
  });
});
