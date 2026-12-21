import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { WheelDatePicker } from "./wheel-date-picker";
import { DateInput } from "./date-input";

function openPicker(value: string, onCommit = vi.fn()) {
  const onOpenChange = vi.fn();
  render(<WheelDatePicker open onOpenChange={onOpenChange} value={value} onCommit={onCommit} />);
  return { onCommit, onOpenChange };
}

describe("WheelDatePicker", () => {
  it("shows a day, month and year wheel, in that order from the right", () => {
    openPicker("2027-01-10");
    expect(screen.getByText("أيام")).toBeInTheDocument();
    expect(screen.getByText("شهر")).toBeInTheDocument();
    expect(screen.getByText("سنة")).toBeInTheDocument();

    const columns = screen.getAllByRole("listbox");
    expect(columns.map((c) => c.getAttribute("aria-label"))).toEqual(["أيام الشهر", "الشهر", "السنة"]);
    expect(screen.getAllByRole("option", { selected: true }).map((o) => o.textContent)).toEqual(["10", "1", "2027"]);
  });

  it("commits the ISO value the wheel is showing", () => {
    const { onCommit, onOpenChange } = openPicker("2027-01-10");

    const days = screen.getByRole("listbox", { name: "أيام الشهر" });
    for (let i = 0; i < 5; i += 1) fireEvent.keyDown(days, { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("button", { name: "حفظ" }));

    expect(onCommit).toHaveBeenCalledWith("2027-01-15");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("clamps the day when the month is scrolled to a shorter one", () => {
    const { onCommit } = openPicker("2027-01-31");

    fireEvent.keyDown(screen.getByRole("listbox", { name: "الشهر" }), { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("button", { name: "حفظ" }));

    expect(onCommit).toHaveBeenCalledWith("2027-02-28");
  });

  it("moves the year by one and keeps the picked day", () => {
    const { onCommit } = openPicker("2027-03-09");

    fireEvent.keyDown(screen.getByRole("listbox", { name: "السنة" }), { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("button", { name: "حفظ" }));

    expect(onCommit).toHaveBeenCalledWith("2028-03-09");
  });

  it("leaves the old value alone when cancelled", () => {
    const { onCommit, onOpenChange } = openPicker("2027-01-10");

    fireEvent.keyDown(screen.getByRole("listbox", { name: "أيام الشهر" }), { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("button", { name: "إلغاء" }));

    expect(onCommit).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("DateInput", () => {
  afterEach(() => {
    vi.doUnmock("@/lib/wheel-date");
    vi.resetModules();
  });

  it("keeps the native date input when the wheel cannot run", async () => {
    vi.resetModules();
    vi.doMock("@/lib/wheel-date", async (importOriginal) => {
      const actual = await importOriginal<typeof import("@/lib/wheel-date")>();
      return { ...actual, supportsWheelPicker: () => false };
    });
    const { DateInput: FallbackInput } = await import("./date-input");
    const { container } = render(<FallbackInput value="2027-01-10" onValueChange={vi.fn()} required />);
    const input = container.querySelector('input[type="date"]');
    expect(input).not.toBeNull();
    expect(input).toHaveAttribute("required");
  });

  it("shows the wheel control once the page is running", () => {
    const { container } = render(<DateInput value="2027-01-10" onValueChange={vi.fn()} required />);
    const input = container.querySelector('input[type="text"]');
    expect(input).not.toBeNull();
    expect(input).toHaveValue("2027/01/10");
    expect(input).toHaveAttribute("aria-haspopup", "dialog");
  });
});
