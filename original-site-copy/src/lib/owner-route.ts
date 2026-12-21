import { redirect } from "@tanstack/react-router";
import { isPlatformOwner } from "@/lib/platform-access";

/**
 * Guard for screens that belong to the platform owner only.
 * Merchants are sent back to the dashboard, the same way the platform pages already do.
 */
export async function requirePlatformOwner(): Promise<void> {
  if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" });
}
