import type { GroupCustomer, GroupCustomerWithLines, GroupSubscription } from "@/lib/data";

export type GroupMember = { s: GroupSubscription; c: GroupCustomer };

export function membersByGroup(customers: GroupCustomerWithLines[]): Map<string, GroupMember[]> {
  const m = new Map<string, GroupMember[]>();
  for (const c of customers) {
    for (const s of c.subscriptions) {
      const n = s.family_number.trim();
      if (!n) continue;
      const arr = m.get(n) ?? [];
      arr.push({ s, c });
      m.set(n, arr);
    }
  }
  return m;
}

export const FAMILY_GROUP_CAPACITY_GB = 200;

/** The line's own capacity; 200 GB only when the merchant has not set one. */
export function familyGroupCapacity(members: GroupMember[], capacityGb: number | null | undefined = FAMILY_GROUP_CAPACITY_GB) {
  const capacity = Number(capacityGb) > 0 ? Number(capacityGb) : FAMILY_GROUP_CAPACITY_GB;
  const allocatedGb = members.reduce((total, { s, c }) => {
    if (s.status !== "active" || c.status !== "active" || s.package_type === "air") return total;
    return total + Math.max(0, Number(s.size_gb) || 0);
  }, 0);

  return {
    capacityGb: capacity,
    allocatedGb,
    remainingGb: capacity - allocatedGb,
  };
}

