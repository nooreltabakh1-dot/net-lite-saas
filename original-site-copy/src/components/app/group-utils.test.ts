import { describe, expect, it } from "vitest";
import { familyGroupCapacity, type GroupMember } from "./group-utils";

function member(sizeGb: number, overrides: Partial<GroupMember["s"]> = {}, customerStatus = "active"): GroupMember {
  return {
    s: {
      status: "active",
      package_type: "mobile",
      size_gb: sizeGb,
      ...overrides,
    } as GroupMember["s"],
    c: { status: customerStatus } as GroupMember["c"],
  };
}

describe("familyGroupCapacity", () => {
  it("falls back to 200 GB when the line has no capacity of its own", () => {
    const quota = familyGroupCapacity([member(50)]);
    expect(quota.capacityGb).toBe(200);
    expect(quota.remainingGb).toBe(150);
  });

  it("uses the capacity the merchant set on the line", () => {
    const quota = familyGroupCapacity([member(50), member(100)], 400);
    expect(quota.capacityGb).toBe(400);
    expect(quota.allocatedGb).toBe(150);
    expect(quota.remainingGb).toBe(250);
  });

  it("goes negative when the line is over its own capacity", () => {
    const quota = familyGroupCapacity([member(150), member(150)], 200);
    expect(quota.remainingGb).toBe(-100);
  });

  it("ignores inactive lines, archived customers and air packages", () => {
    const quota = familyGroupCapacity(
      [member(100), member(100, { status: "reserved" }), member(100, {}, "archived"), member(100, { package_type: "air" })],
      300,
    );
    expect(quota.allocatedGb).toBe(100);
    expect(quota.remainingGb).toBe(200);
  });

  it("ignores a nonsense capacity and keeps the default", () => {
    expect(familyGroupCapacity([member(10)], 0).capacityGb).toBe(200);
    expect(familyGroupCapacity([member(10)], null).capacityGb).toBe(200);
  });
});
