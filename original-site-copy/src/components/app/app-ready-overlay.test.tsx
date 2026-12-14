import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { AppReadyOverlay } from "@/components/app/app-ready-overlay";
import { markAppReady } from "@/lib/app-ready";

describe("AppReadyOverlay", () => {
  beforeEach(() => {
    delete document.documentElement.dataset["netLiteAppReady"];
  });

  it("does not cover the app when readiness was signaled before mount", () => {
    markAppReady();

    render(<AppReadyOverlay />);

    expect(screen.queryByRole("status", { name: "جارٍ تشغيل Net Lite" })).not.toBeInTheDocument();
  });

  it("removes the startup overlay when readiness is signaled after mount", () => {
    render(<AppReadyOverlay />);

    expect(screen.getByRole("status", { name: "جارٍ تشغيل Net Lite" })).toBeInTheDocument();

    act(() => {
      markAppReady();
    });

    expect(screen.queryByRole("status", { name: "جارٍ تشغيل Net Lite" })).not.toBeInTheDocument();
  });
});
