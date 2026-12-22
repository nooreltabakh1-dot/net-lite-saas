/** Pure helpers for the merchant backup window (kept out of the component so they can be tested). */

export const BACKUP_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Difference between the server clock and the device clock, so a wrong device
 * clock cannot make the countdown, or the button, disagree with the server.
 */
export function serverClockOffsetMs(serverNow: string | null | undefined, localNow: number): number {
  if (!serverNow) return 0;
  const parsed = Date.parse(serverNow);
  return Number.isFinite(parsed) ? parsed - localNow : 0;
}

export function remainingMs(
  nextAvailableAt: string | null | undefined,
  offsetMs: number,
  localNow: number,
): number {
  if (!nextAvailableAt) return 0;
  const target = Date.parse(nextAvailableAt);
  if (!Number.isFinite(target)) return 0;
  return Math.max(0, target - (localNow + offsetMs));
}

/** HH:MM:SS, clamped at zero. */
export function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
}
