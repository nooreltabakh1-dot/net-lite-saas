/**
 * Per-endpoint delivery bookkeeping stored in user_notifications.payload.
 * Only subscription row IDs are persisted; endpoint URLs and credentials never are.
 */
export function readDeliveredPushSubscriptionIds(payload: unknown): string[] {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return [];
  const value = (payload as Record<string, unknown>).pushDeliveredSubscriptionIds;
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is string => typeof id === "string" && id.length > 0))];
}

export function markPushSubscriptionDelivered(deliveredIds: string[], subscriptionId: string): string[] {
  if (!subscriptionId) return [...new Set(deliveredIds.filter(Boolean))];
  return [...new Set([...deliveredIds.filter(Boolean), subscriptionId])];
}

export function shouldAttemptPushSubscription(subscriptionId: string, deliveredIds: string[]): boolean {
  return !!subscriptionId && !deliveredIds.includes(subscriptionId);
}

export function haveAllPushSubscriptionsBeenHandled(subscriptionIds: string[], deliveredIds: string[]): boolean {
  return subscriptionIds.length > 0 && subscriptionIds.every((id) => deliveredIds.includes(id));
}
