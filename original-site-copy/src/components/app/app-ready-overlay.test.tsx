import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { supabase } from "@/integrations/supabase/client";
import { AppReadyOverlay } from "@/components/app/app-ready-overlay";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }),
    },
  },
}));

describe("AppReadyOverlay", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the reference-matched Net Lite intro for 4.2 seconds on app load", async () => {
    vi.mocked(supabase.auth.getUser).mockResolvedValue({ data: { user: null }, error: null } as any);
    vi.useFakeTimers();
    const { container } = render(<AppReadyOverlay />);
    await act(async () => {
      await Promise.resolve();
    });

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

  it("falls back to the Etisalat intro when auth never resolves", () => {
    vi.mocked(supabase.auth.getUser).mockReturnValue(new Promise(() => {}) as ReturnType<typeof supabase.auth.getUser>);
    vi.useFakeTimers();

    const { container } = render(<AppReadyOverlay />);

    expect(container.querySelector(".nl-intro-pending")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1200);
    });

    expect(container.querySelector(".nl-startup-overlay")).toBeInTheDocument();
    expect(container.querySelector(".nl-startup-overlay")).not.toHaveClass("nl-intro-pending");
    expect(container.querySelector(".nl-intro-stage")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(4200);
    });

    expect(container.querySelector(".nl-startup-overlay")).not.toBeInTheDocument();
  });
});
