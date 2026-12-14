// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  APPLICATION_RATE_LIMIT_MAX_ATTEMPTS,
  APPLICATION_RATE_LIMIT_WINDOW_MS,
  TURNSTILE_ACTION,
  fingerprintClientIp,
  isTurnstileVerificationAccepted,
} from "./tenant-application-security";

describe("tenant application security", () => {
  it("uses a bounded per-IP rate limit policy", () => {
    expect(APPLICATION_RATE_LIMIT_MAX_ATTEMPTS).toBe(5);
    expect(APPLICATION_RATE_LIMIT_WINDOW_MS).toBe(15 * 60_000);
  });

  it("creates a stable keyed fingerprint without returning the raw IP", async () => {
    const first = await fingerprintClientIp("203.0.113.10", "test-secret");
    const repeated = await fingerprintClientIp("203.0.113.10", "test-secret");
    const differentIp = await fingerprintClientIp("203.0.113.11", "test-secret");
    const differentSecret = await fingerprintClientIp("203.0.113.10", "other-secret");

    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(first).toBe(repeated);
    expect(first).not.toContain("203.0.113.10");
    expect(first).not.toBe(differentIp);
    expect(first).not.toBe(differentSecret);
  });

  it("accepts only successful Turnstile responses for the expected host and action", () => {
    expect(isTurnstileVerificationAccepted({
      success: true,
      hostname: "net.lite1.workers.dev",
      action: TURNSTILE_ACTION,
    }, "net.lite1.workers.dev")).toBe(true);

    expect(isTurnstileVerificationAccepted({
      success: false,
      hostname: "net.lite1.workers.dev",
      action: TURNSTILE_ACTION,
    }, "net.lite1.workers.dev")).toBe(false);
    expect(isTurnstileVerificationAccepted({
      success: true,
      hostname: "attacker.example",
      action: TURNSTILE_ACTION,
    }, "net.lite1.workers.dev")).toBe(false);
    expect(isTurnstileVerificationAccepted({
      success: true,
      hostname: "net.lite1.workers.dev",
      action: "other_action",
    }, "net.lite1.workers.dev")).toBe(false);
  });
});
