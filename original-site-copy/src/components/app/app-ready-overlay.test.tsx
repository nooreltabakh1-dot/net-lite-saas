import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AppReadyOverlay } from "@/components/app/app-ready-overlay";

describe("AppReadyOverlay", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the reference-matched Net Lite intro for 4.2 seconds on app load", () => {
    vi.useFakeTimers();
    const { container } = render(<AppReadyOverlay />);

    expect(container.querySelector(".nl-startup-overlay")).toBeInTheDocument();
    expect(container.querySelector(".nl-intro-stage")).toBeInTheDocument();
    expect(container.querySelector('.nl-intro-monogram[viewBox="0 0 302 351"]')).toBeInTheDocument();
    expect(container.querySelectorAll(".nl-intro-part")).toHaveLength(3);
    expect(container.querySelector(".nl-intro-lift")).toBeInTheDocument();
    expect(container.querySelector(".nl-intro-wordmark")).toHaveTextContent("Net Lite");

    act(() => {
      vi.advanceTimersByTime(4199);
    });
    expect(container.querySelector(".nl-startup-overlay")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(container.querySelector(".nl-startup-overlay")).not.toBeInTheDocument();
  });
});
