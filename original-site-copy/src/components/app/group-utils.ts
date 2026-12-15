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
