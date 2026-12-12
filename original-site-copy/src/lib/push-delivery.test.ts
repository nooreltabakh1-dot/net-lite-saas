import { describe, expect, it } from "vitest";
import {
  haveAllPushSubscriptionsBeenHandled,
  markPushSubscriptionDelivered,
  readDeliveredPushSubscriptionIds,
  shouldAttemptPushSubscription,
} from "./push-delivery";

describe("per-endpoint Push delivery state", () => {
  it("reads only unique non-empty subscription IDs from notification payloads", () => {
    expect(readDeliveredPushSubscriptionIds({
      pushDeliveredSubscriptionIds: ["device-a", "device-a", "", 12, "device-b"],
    })).toEqual(["device-a", "device-b"]);
    expect(readDeliveredPushSubscriptionIds(null)).toEqual([]);
    expect(readDeliveredPushSubscriptionIds({ pushDeliveredSubscriptionIds: "device-a" })).toEqual([]);
  });

  it("records a successful endpoint without duplicating its ID", () => {
    expect(markPushSubscriptionDelivered(["device-a"], "device-b")).toEqual(["device-a", "device-b"]);
    expect(markPushSubscriptionDelivered(["device-a"], "device-a")).toEqual(["device-a"]);
  });

  it("skips only endpoints already recorded as delivered", () => {
    expect(shouldAttemptPushSubscription("device-a", ["device-a"])).toBe(false);
    expect(shouldAttemptPushSubscription("device-b", ["device-a"])).toBe(true);
  });

  it("completes only when every current endpoint has a terminal delivery result", () => {
    expect(haveAllPushSubscriptionsBeenHandled(["a", "b"], ["a"])).toBe(false);
    expect(haveAllPushSubscriptionsBeenHandled(["a", "b"], ["a", "b"])).toBe(true);
    expect(haveAllPushSubscriptionsBeenHandled([], ["a"])).toBe(false);
  });
});
