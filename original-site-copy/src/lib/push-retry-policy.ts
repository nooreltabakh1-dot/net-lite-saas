export const MAX_PUSH_DELIVERY_ATTEMPTS = 5;

// Delays after attempts 1-4. The fifth attempt is the final automatic attempt.
const retryDelaysMs = [
  15 * 60_000,
  60 * 60_000,
  4 * 60 * 60_000,
  12 * 60 * 60_000,
] as const;

export function nextPushRetryAt(attemptCount: number, now = new Date()): string | null {
  if (!Number.isInteger(attemptCount) || attemptCount < 1 || attemptCount >= MAX_PUSH_DELIVERY_ATTEMPTS) {
    return null;
  }
  return new Date(now.getTime() + retryDelaysMs[attemptCount - 1]).toISOString();
}
