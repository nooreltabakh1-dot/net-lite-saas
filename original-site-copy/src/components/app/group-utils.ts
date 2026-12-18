import type { GroupCustomer, GroupCustomerWithLines, GroupSubscription } from "@/lib/data";
import { groupActivationNumbers } from "@/lib/rules";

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

export function familyGroupCapacity(members: GroupMember[]) {
  const allocatedGb = members.reduce((total, { s, c }) => {
    if (s.status !== "active" || c.status === "archived" || s.package_type === "air") return total;
    return total + Math.max(0, Number(s.size_gb) || 0);
  }, 0);

  return {
    capacityGb: FAMILY_GROUP_CAPACITY_GB,
    allocatedGb,
    remainingGb: FAMILY_GROUP_CAPACITY_GB - allocatedGb,
  };
}

export function copyableNumbers(members: GroupMember[]): string[] {
  return groupActivationNumbers(
    members.map(({ s, c }) => ({
      activation_number: s.activation_number,
      status: s.status,
      package_type: s.package_type,
      customer_status: c.status,
    })),
  );
}
