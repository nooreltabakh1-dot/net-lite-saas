import { describe, expect, it } from "vitest";
import {
  isOmdaaWebhookV2Timestamp,
  isSupportedOmdaaWebhookV2Event,
  omdaaWebhookV2HmacHex,
  omdaaWebhookV2PayloadFingerprint,
  verifyOmdaaWebhookV2Signature,
} from "./omdaa-webhook-v2.server";

describe("fresh Omdaa webhook v2 contract", () => {
  it("verifies HMAC-SHA256 against the exact raw body", async () => {
    const secret = "local-test-secret";
    const rawBody = '{"event":"message.received","data":{"message":"مرحبا"}}';
    const signature = await omdaaWebhookV2HmacHex(secret, rawBody);

    expect(await verifyOmdaaWebhookV2Signature(rawBody, signature, secret)).toBe(true);
    expect(await verifyOmdaaWebhookV2Signature(rawBody + " ", signature, secret)).toBe(false);
    expect(await verifyOmdaaWebhookV2Signature(rawBody, null, secret)).toBe(false);
    expect(await verifyOmdaaWebhookV2Signature(rawBody, "sha256=" + signature, secret)).toBe(false);
    expect(await verifyOmdaaWebhookV2Signature(rawBody, signature, "")).toBe(false);
  });

  it("accepts only the three event names listed in the supplied guide", () => {
    expect(isSupportedOmdaaWebhookV2Event("message.received")).toBe(true);
    expect(isSupportedOmdaaWebhookV2Event("session.connected")).toBe(true);
    expect(isSupportedOmdaaWebhookV2Event("session.disconnected")).toBe(true);
    expect(isSupportedOmdaaWebhookV2Event("message.incoming")).toBe(false);
    expect(isSupportedOmdaaWebhookV2Event("session:connected")).toBe(false);
  });

  it("validates ISO 8601 timestamps with an explicit timezone", () => {
    expect(isOmdaaWebhookV2Timestamp("2026-12-12T20:15:30.123Z")).toBe(true);
    expect(isOmdaaWebhookV2Timestamp("2026-12-12T22:15:30+02:00")).toBe(true);
    expect(isOmdaaWebhookV2Timestamp("yesterday")).toBe(false);
    expect(isOmdaaWebhookV2Timestamp("2026-12-12")).toBe(false);
  });

  it("fingerprints identical raw payloads consistently and distinguishes changed bytes", async () => {
    const rawBody = '{"event":"session.connected"}';
    expect(await omdaaWebhookV2PayloadFingerprint(rawBody)).toBe(
      await omdaaWebhookV2PayloadFingerprint(rawBody),
    );
    expect(await omdaaWebhookV2PayloadFingerprint(rawBody)).not.toBe(
      await omdaaWebhookV2PayloadFingerprint(rawBody + " "),
    );
  });
});
