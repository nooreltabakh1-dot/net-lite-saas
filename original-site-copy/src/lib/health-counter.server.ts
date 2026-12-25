// Counts the failures the site itself sees, so something outside the site can
// notice them.
//
// The uptime worker already notices a site that stops answering. It cannot see
// the quieter failure: the site answers, but requests are failing inside it, or
// a background job stopped running. Those only went to the Cloudflare logs,
// which nobody watches.
//
// The count lives in the same Workers KV namespace the uptime worker reads
// (binding HEALTH here, STATE there). One key per kind per hour, so the number
// resets by itself and an old hour costs nothing: two days of time-to-live and
// then it is gone. Counting is best effort by design — a failure to count must
// never change what the visitor gets, and it must never throw inside an error
// path that is already handling a failure.

type KvLike = {
  get: (key: string) => Promise<string | null>;
  put: (key: string, value: string, options?: { expirationTtl?: number }) => Promise<void>;
};

export type WaitUntilHost = { waitUntil?: (promise: Promise<unknown>) => void };

export type PlatformFailureKind = "server-error" | "background-job";

const TTL_SECONDS = 2 * 24 * 60 * 60;

function hourBucket(now: Date = new Date()): string {
  // yyyy-mm-ddThh in UTC: one key per hour, no cleanup job needed.
  return now.toISOString().slice(0, 13);
}

export function platformFailureKey(kind: PlatformFailureKind, now: Date = new Date()): string {
  return `health:${kind}:${hourBucket(now)}`;
}

export function recordPlatformFailure(
  env: unknown,
  context: WaitUntilHost | undefined,
  kind: PlatformFailureKind,
): void {
  const kv = (env as { HEALTH?: KvLike } | undefined)?.HEALTH;
  if (!kv || typeof kv.get !== "function" || typeof kv.put !== "function") return;

  const key = platformFailureKey(kind);
  const work = (async () => {
    try {
      const current = Number(await kv.get(key)) || 0;
      await kv.put(key, String(current + 1), { expirationTtl: TTL_SECONDS });
    } catch {
      // Counting is not worth a second failure.
    }
  })();

  if (context && typeof context.waitUntil === "function") context.waitUntil(work);
  else void work;
}
