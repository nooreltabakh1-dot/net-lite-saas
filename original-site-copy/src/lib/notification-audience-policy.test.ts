import { describe, expect, it } from "vitest";
import { isNotificationAudienceScopeValid } from "./notification-audience-policy";

describe("notification audience isolation", () => {
  it("allows owner notifications only for the platform owner in global scope", () => {
    expect(isNotificationAudienceScopeValid("owner", null, true, false)).toBe(true);
    expect(isNotificationAudienceScopeValid("owner", "tenant-1", true, true)).toBe(false);
    expect(isNotificationAudienceScopeValid("owner", null, false, false)).toBe(false);
  });

  it("allows merchant notifications only for active tenant members who are not platform owners", () => {
    expect(isNotificationAudienceScopeValid("merchant", "tenant-1", false, true)).toBe(true);
    expect(isNotificationAudienceScopeValid("merchant", "tenant-1", true, true)).toBe(false);
    expect(isNotificationAudienceScopeValid("merchant", "tenant-1", false, false)).toBe(false);
    expect(isNotificationAudienceScopeValid("merchant", null, false, true)).toBe(false);
  });
});
