import { beforeEach, describe, expect, it, vi } from "vitest";

const isPlatformOwner = vi.fn();

vi.mock("@/lib/platform-access", () => ({ isPlatformOwner: () => isPlatformOwner() }));

async function thrownByGuard(): Promise<unknown> {
  const { requirePlatformOwner } = await import("./owner-route");
  return requirePlatformOwner().then(() => null, (error: unknown) => error);
}

describe("requirePlatformOwner", () => {
  beforeEach(() => {
    isPlatformOwner.mockReset();
  });

  it("sends a merchant back to the dashboard", async () => {
    isPlatformOwner.mockResolvedValue(false);
    const thrown = await thrownByGuard();
    expect(thrown).not.toBeNull();
    const target = [
      (thrown as { options?: { to?: string } })?.options?.to,
      (thrown as { to?: string })?.to,
      (thrown as { href?: string })?.href,
      (thrown as { url?: string })?.url,
      (thrown as Error)?.message,
    ].filter(Boolean).join(" ");
    expect(target).toContain("dashboard");
  });

  it("lets the platform owner through", async () => {
    isPlatformOwner.mockResolvedValue(true);
    await expect(thrownByGuard()).resolves.toBeNull();
  });
});
