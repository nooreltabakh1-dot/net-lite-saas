export type NotificationAudience = "merchant" | "owner";

/** Reject audience/tenant combinations that could cross account boundaries. */
export function isNotificationAudienceScopeValid(
  audience: NotificationAudience,
  tenantId: string | null,
  isPlatformOwner: boolean,
  isActiveTenantMember: boolean,
): boolean {
  if (audience === "owner") return tenantId === null && isPlatformOwner;
  return tenantId !== null && !isPlatformOwner && isActiveTenantMember;
}
