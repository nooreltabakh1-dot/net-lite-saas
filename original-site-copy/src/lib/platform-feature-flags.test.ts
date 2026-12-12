import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpcMock } = vi.hoisted(() => ({ rpcMock: vi.fn() }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: rpcMock },
}));

describe("platform feature rollout checks", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("rejects malformed feature keys without calling the database", async () => {
    const { isPlatformFeatureEnabled } = await import("./platform-feature-flags");

    await expect(isPlatformFeatureEnabled("Bad Key")).resolves.toBe(false);
    await expect(isPlatformFeatureEnabled("../unsafe")).resolves.toBe(false);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("asks the database about the signed-in tenant using the exact feature key", async () => {
    rpcMock.mockResolvedValue({ data: true, error: null });
    const { isPlatformFeatureEnabled } = await import("./platform-feature-flags");

    await expect(isPlatformFeatureEnabled("new_customer_report")).resolves.toBe(true);
    expect(rpcMock).toHaveBeenCalledOnce();
    expect(rpcMock).toHaveBeenCalledWith("is_platform_feature_enabled", {
      p_feature_key: "new_customer_report",
    });
  });

  it("fails closed unless the database returns boolean true", async () => {
    rpcMock.mockResolvedValue({ data: "true", error: null });
    const { isPlatformFeatureEnabled } = await import("./platform-feature-flags");

    await expect(isPlatformFeatureEnabled("new_customer_report")).resolves.toBe(false);
  });

  it("surfaces database errors instead of silently enabling a feature", async () => {
    rpcMock.mockResolvedValue({ data: null, error: new Error("database unavailable") });
    const { isPlatformFeatureEnabled } = await import("./platform-feature-flags");

    await expect(isPlatformFeatureEnabled("new_customer_report")).rejects.toThrow(
      "database unavailable",
    );
  });
});
