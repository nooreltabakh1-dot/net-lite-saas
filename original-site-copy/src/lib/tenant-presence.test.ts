import { describe, expect, it } from "vitest";
import { isTenantOnline, TENANT_ONLINE_WINDOW_MS } from "./tenant-presence";

describe("Merchant presence freshness", () => {
  const now = Date.parse("2026-12-11T12:00:00.000Z");

  it("marks a recent heartbeat as online", () => {
    expect(isTenantOnline(new Date(now - 45_000).toISOString(), now)).toBe(true);
  });

  it("keeps a heartbeat online at the freshness boundary", () => {
    expect(isTenantOnline(new Date(now - TENANT_ONLINE_WINDOW_MS).toISOString(), now)).toBe(true);
  });

  it("marks an expired heartbeat as offline", () => {
    expect(isTenantOnline(new Date(now - TENANT_ONLINE_WINDOW_MS - 1).toISOString(), now)).toBe(false);
  });

  it("does not treat future timestamps as online", () => {
    expect(isTenantOnline(new Date(now + 1).toISOString(), now)).toBe(false);
  });

  it.each([null, undefined, "", "not-a-date"])("treats missing or invalid timestamps as offline (%s)", value => {
    expect(isTenantOnline(value, now)).toBe(false);
  });
});
