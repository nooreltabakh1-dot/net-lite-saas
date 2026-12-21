import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AppReadyOverlay } from "@/components/app/app-ready-overlay";

const { getUser, maybeSingle, resolveCurrentTenantId } = vi.hoisted(() => ({
  getUser: vi.fn(),
  maybeSingle: vi.fn(),
  resolveCurrentTenantId: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getUser },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle }),
      }),
    }),
  },
}));

vi.mock("@/lib/tenant-context", () => ({
  resolveCurrentTenantId,
}));

describe("AppReadyOverlay", () => {
  beforeEach(() => {
    getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
    resolveCurrentTenantId.mockResolvedValue("tenant-1");
    maybeSingle.mockResolvedValue({ data: { slug: "merchant-one", brand: "etisalat" }, error: null });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("shows the new Net Lite brand intro for four seconds on app load", async () => {
    vi.useFakeTimers();
    const { container } = render(<AppReadyOverlay />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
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

  it("renders the purple overlay when the tenant brand is we", async () => {
    maybeSingle.mockResolvedValueOnce({ data: { slug: "merchant-one", brand: "we" }, error: null });
    const { container } = render(<AppReadyOverlay />);

    await waitFor(() => expect(container.querySelector(".nl-we-startup-overlay")).toBeInTheDocument());
  });

  it("renders the red overlay when the tenant brand is etisalat", async () => {
    maybeSingle.mockResolvedValueOnce({ data: { slug: "we-legacy", brand: "etisalat" }, error: null });
    const { container } = render(<AppReadyOverlay />);

    await waitFor(() => expect(container.querySelector(".nl-intro-app-icon")).toBeInTheDocument());
    expect(container.querySelector(".nl-we-startup-overlay")).not.toBeInTheDocument();
  });

  it("falls back to the slug prefix when the tenant has no brand", async () => {
    maybeSingle.mockResolvedValueOnce({ data: { slug: "we-legacy" }, error: null });
    const { container } = render(<AppReadyOverlay />);

    await waitFor(() => expect(container.querySelector(".nl-we-startup-overlay")).toBeInTheDocument());
  });
});
