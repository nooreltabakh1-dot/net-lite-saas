/**
 * One switch for one WhatsApp number.
 *
 * A number serves every section assigned to it, and the customer who writes to
 * it does not know sections exist. So the merchant's switch, the state it
 * shows, and the rule the webhook obeys are all the number's: on only when
 * every section on that number is on, and turning it off turns it off for the
 * whole number.
 *
 * These helpers are pure so the rule can be tested without a database.
 */

export type ConnectionAssignment = {
  tenant_id: string;
  connection_id: string;
};

/**
 * The sections that share a number with this one, always including it.
 *
 * A section with no connection yet stands alone: its own row is the truth
 * until a number is assigned to it.
 */
export function sectionsOnNumber(tenantId: string, assignments: ConnectionAssignment[]): string[] {
  const connections = new Set(
    assignments.filter((row) => row.tenant_id === tenantId).map((row) => row.connection_id),
  );
  if (!connections.size) return [tenantId];
  const sections = new Set<string>([tenantId]);
  for (const row of assignments) {
    if (connections.has(row.connection_id)) sections.add(row.tenant_id);
  }
  return [...sections];
}

/**
 * What the switch shows and what the bot obeys: the number answers only when
 * every section on it has the switch on. A section with no row has never been
 * turned on and counts as off.
 */
export function numberSwitchState(
  rows: { tenant_id: string; enabled: boolean }[],
  sections: string[],
): boolean {
  if (!sections.length) return false;
  const stored = new Map(rows.map((row) => [row.tenant_id, row.enabled === true]));
  return sections.every((tenantId) => stored.get(tenantId) === true);
}
