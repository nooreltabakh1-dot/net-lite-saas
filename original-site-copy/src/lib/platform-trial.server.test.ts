import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  adminFromMock,
  settingsMaybeSingle,
  settingsEqMock,
  settingsSelectMock,
} = vi.hoisted(() => ({
  adminFromMock: vi.fn(),
  settingsMaybeSingle: vi.fn(),
  settingsEqMock: vi.fn(),
  settingsSelectMock: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: adminFromMock },
}));

describe("tenant premium access", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    settingsSelectMock.mockReturnValue({ eq: settingsEqMock });
    settingsEqMock.mockReturnValue({ maybeSingle: settingsMaybeSingle });
    adminFromMock.mockReturnValue({ select: settingsSelectMock });
    settingsMaybeSingle.mockResolvedValue({
      data: { test_tenant_id: "test-tenant" },
      error: null,
    });
  });

  it("unlocks premium features for the one owner-selected test tenant without a subscription", async () => {
    const merchantFrom = vi.fn();
    const { getTenantPremiumAccess } = await import("./platform-trial.server");

    await expect(
      getTenantPremiumAccess({ from: merchantFrom }, "test-tenant"),
    ).resolves.toEqual({ allowed: true, trialEndsAt: null, isTrial: false });

    expect(adminFromMock).toHaveBeenCalledWith("platform_release_settings");
    expect(settingsEqMock).toHaveBeenCalledWith("id", true);
    expect(merchantFrom).not.toHaveBeenCalled();
  });

  it("unlocks every merchant while the owner has enabled platform-wide free mode", async () => {
    settingsMaybeSingle
      .mockResolvedValueOnce({ data: { test_tenant_id: null }, error: null })
      .mockResolvedValueOnce({ data: { free_mode: true }, error: null });
    const merchantFrom = vi.fn();
    const { getTenantPremiumAccess } = await import("./platform-trial.server");

    await expect(
      getTenantPremiumAccess({ from: merchantFrom }, "global-free-merchant"),
    ).resolves.toEqual({ allowed: true, trialEndsAt: null, isTrial: false });

    expect(merchantFrom).not.toHaveBeenCalled();
  });

  it("keeps normal merchants subject to their existing paid or trial access", async () => {
    const maybeSingle = vi.fn().mockResolvedValue({
      data: { status: "free", ends_at: null, trial_ends_at: null },
      error: null,
    });
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle,
    };
    const merchantFrom = vi.fn().mockReturnValue(query);
    const { getTenantPremiumAccess } = await import("./platform-trial.server");

    await expect(
      getTenantPremiumAccess({ from: merchantFrom }, "regular-merchant"),
    ).resolves.toEqual({ allowed: false, trialEndsAt: null, isTrial: false });

    expect(merchantFrom).toHaveBeenCalledWith("platform_subscriptions");
    expect(query.eq).toHaveBeenCalledWith("tenant_id", "regular-merchant");
  });

  it("allows premium access while a free merchant trial is still active", async () => {
    const maybeSingle = vi.fn().mockResolvedValue({
      data: { status: "free", ends_at: null, trial_ends_at: new Date(Date.now() + 86400000).toISOString() },
      error: null,
    });
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle,
    };
    const merchantFrom = vi.fn().mockReturnValue(query);
    const { getTenantPremiumAccess } = await import("./platform-trial.server");

    await expect(
      getTenantPremiumAccess({ from: merchantFrom }, "trial-merchant"),
    ).resolves.toEqual({
      allowed: true,
      trialEndsAt: expect.any(String),
      isTrial: true,
    });
  });

  it("keeps expired paid subscriptions locked out of premium features", async () => {
    const maybeSingle = vi.fn().mockResolvedValue({
      data: { status: "expired", ends_at: "2026-11-01T00:00:00.000Z", trial_ends_at: new Date(Date.now() + 86400000).toISOString() },
      error: null,
    });
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle,
    };
    const merchantFrom = vi.fn().mockReturnValue(query);
    const { getTenantPremiumAccess } = await import("./platform-trial.server");

    await expect(
      getTenantPremiumAccess({ from: merchantFrom }, "expired-merchant"),
    ).resolves.toEqual({ allowed: false, trialEndsAt: null, isTrial: false });
  });

  it("fails closed if the owner-controlled test tenant setting cannot be checked", async () => {
    settingsMaybeSingle.mockResolvedValue({
      data: null,
      error: new Error("database unavailable"),
    });
    const merchantFrom = vi.fn();
    const { getTenantPremiumAccess } = await import("./platform-trial.server");

    await expect(
      getTenantPremiumAccess({ from: merchantFrom }, "regular-merchant"),
    ).rejects.toThrow("تعذر التحقق من صلاحيات حساب الاختبار");
    expect(merchantFrom).not.toHaveBeenCalled();
  });
});
