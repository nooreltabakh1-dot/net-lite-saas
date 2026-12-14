import { beforeEach, describe, expect, it, vi } from "vitest";

import { markAppReady, subscribeToAppReady } from "@/lib/app-ready";

describe("app readiness handshake", () => {
  beforeEach(() => {
    delete document.documentElement.dataset["netLiteAppReady"];
  });

  it("observes readiness when the child signals before the root subscribes", () => {
    markAppReady();

    const onReady = vi.fn();
    const unsubscribe = subscribeToAppReady(onReady);

    expect(onReady).toHaveBeenCalledTimes(1);

    // The persisted marker and event together must not notify twice.
    markAppReady();
    expect(onReady).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("observes readiness when the root subscribes before the child signals", () => {
    const onReady = vi.fn();
    const unsubscribe = subscribeToAppReady(onReady);

    expect(onReady).not.toHaveBeenCalled();
    markAppReady();
    expect(onReady).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});
