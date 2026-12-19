import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AppReadyOverlay } from "@/components/app/app-ready-overlay";

describe("AppReadyOverlay", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the new Net Lite brand intro for four seconds on app load", () => {
    vi.useFakeTimers();
    const { container } = render(<AppReadyOverlay />);

    expect(container.querySelector(".nl-startup-overlay")).toBeInTheDocument();
    expect(container.querySelector(".nl-intro-app-icon")).toBeInTheDocument();
    expect(container.querySelector(".nl-intro-monogram")).toBeInTheDocument();
    expect(container.querySelector(".nl-intro-wordmark")).toHaveTextContent("Net Lite");

    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(container.querySelector(".nl-startup-overlay")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(container.querySelector(".nl-startup-overlay")).not.toBeInTheDocument();
  });
});
