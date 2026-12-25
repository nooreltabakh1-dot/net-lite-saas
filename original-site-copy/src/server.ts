import "./lib/error-capture";
import { setPushWorkerEnvironment, setWorkerExecutionContext } from "./lib/push-queue-runtime.server";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { recordPlatformFailure, type WaitUntilHost } from "./lib/health-counter.server";

type ServerEntry = {
  fetch: (request: Request, options?: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(
  response: Response,
  env?: unknown,
  context?: unknown,
): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  recordPlatformFailure(env, context as WaitUntilHost | undefined, "server-error");
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

// Hashed files under /assets/ are served immutable by public/_headers, so the HTML
// entry that names those hashes must always be revalidated: otherwise a browser can
// pair fresh HTML with a stale asset map and request chunks that no longer exist.
function withHtmlCachePolicy(response: Response): Response {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("text/html")) return response;
  if (response.headers.has("cache-control")) return response;
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-cache");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

// Hosting compresses every response at the edge. Never compress a body (gzip, brotli,
// CompressionStream) or set content-encoding here or in a server route: the body gets encoded
// twice and renders garbled.
// Security headers on every response this Worker returns. The app is rendered as
// HTML by the Worker itself, so Cloudflare's static _headers file cannot cover it.
// A Content-Security-Policy is deliberately left out: the app loads inline styles,
// Supabase, Turnstile and Google sign-in, and a policy written without auditing
// each of those would break the site rather than protect it.
const SECURITY_HEADERS: Record<string, string> = {
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
};

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value);
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request: Request, options?: unknown, context?: unknown) {
    setPushWorkerEnvironment(options);
    setWorkerExecutionContext(context);
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, options);
      return withSecurityHeaders(withHtmlCachePolicy(await normalizeCatastrophicSsrResponse(response, options, context)));
    } catch (error) {
      console.error(error);
      recordPlatformFailure(options, context as WaitUntilHost | undefined, "server-error");
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
  async queue(batch: {
    queue: string;
    messages: Array<{
      body: unknown;
      ack: () => void;
      retry: (options?: { delaySeconds?: number }) => void;
    }>;
  }, env?: unknown) {
    setPushWorkerEnvironment(env);
    const { dispatchPlatformAnnouncementPush } = await import("./lib/push.server");
    await Promise.all(batch.messages.map(async (message) => {
      const body = message.body && typeof message.body === "object"
        ? message.body as { notificationId?: unknown } : {};
      if (typeof body.notificationId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.notificationId)) {
        message.ack();
        return;
      }
      try {
        await dispatchPlatformAnnouncementPush(body.notificationId);
        message.ack();
      } catch (error) {
        const errorName = error instanceof Error ? error.name : "UnknownError";
        console.error("[Platform announcement Push queue] delivery failed", { errorName });
        recordPlatformFailure(env, undefined, "background-job");
        message.retry({ delaySeconds: 10 });
      }
    }));
  },
  scheduled(controller: { cron: string; scheduledTime: number }, _env: unknown, context: { waitUntil: (promise: Promise<unknown>) => void }) {
    setPushWorkerEnvironment(_env);
    context.waitUntil((async () => {
      const { cleanupInvoiceImageQueue } = await import("./lib/invoice-image-cleanup.server");
      const { cleanupOrphanedStorage } = await import("./lib/orphan-storage-cleanup.server");
      const { processFamilyDiscountPushReminders } = await import("./lib/family-discount-push.server");
      const {
        retryPendingPushNotifications,
        issueScheduledRenewalInvoicesAndDispatchPush,
        sendDailySubscriptionReminders,
        cleanupExpiredPendingApplicationPushSubscriptions,
      } = await import("./lib/push.server");

      // Keep daily maintenance at 06:00 UTC (08:00 Cairo); drain the Push queue every 5 minutes.
      const scheduledAt = new Date(controller.scheduledTime);
      const isDailyMaintenance = scheduledAt.getUTCHours() === 6 && scheduledAt.getUTCMinutes() === 0;
      // Announcements have their own one-minute schedule so they can go out
      // three a minute with a twenty-second gap between messages.
      if (controller.cron === "*/1 * * * *") {
        const { sendPacedAnnouncementBatch } = await import("./lib/push.server");
        try {
          const result = await sendPacedAnnouncementBatch();
          if (result.sent || result.failed || result.stopped) {
            console.log("[Announcement sender]", result);
          }
        } catch (error) {
          console.error("[Announcement sender] failed", error instanceof Error ? error.name : "UnknownError");
        }
        return;
      }

      const jobs: Array<{ name: string; run: () => Promise<unknown> }> = [
        { name: "Push delivery retries", run: retryPendingPushNotifications },
        { name: "merchant family discount reminders", run: processFamilyDiscountPushReminders },
        { name: "scheduled renewal invoices", run: issueScheduledRenewalInvoicesAndDispatchPush },
        // Every five minutes, not once a day: the window is fifteen minutes of
        // silence, and a nightly run would let a finished conversation sit for a
        // day. One statement, so the sweep stays cheap.
        {
          name: "WhatsApp conversation retention",
          run: async () => {
            const { supabaseAdmin } = await import("./integrations/supabase/client.server");
            const { pruneWhatsappConversations } = await import("./lib/whatsapp-ai/retention.server");
            return pruneWhatsappConversations(supabaseAdmin);
          },
        },
      ];
      if (isDailyMaintenance) {
        jobs.push(
          { name: "subscription reminders", run: sendDailySubscriptionReminders },
          { name: "expired Push cleanup", run: cleanupExpiredPendingApplicationPushSubscriptions },
          { name: "invoice image cleanup", run: cleanupInvoiceImageQueue },
          { name: "orphan Storage cleanup", run: cleanupOrphanedStorage },
        );
      }

      // A failed retry sweep must never suppress the independent daily jobs.
      const results = await Promise.allSettled(jobs.map((job) => job.run()));
      results.forEach((result, index) => {
        const name = jobs[index].name;
        if (result.status === "rejected") {
          const errorName = result.reason instanceof Error ? result.reason.name : "UnknownError";
          console.error(`[Scheduled ${name}] failed`, { errorName });
          recordPlatformFailure(_env, context, "background-job");
        } else if (name === "Push delivery retries") {
          const value = result.value && typeof result.value === "object"
            ? result.value as Record<string, unknown> : {};
          const metrics = {
            scanned: Number(value.scanned ?? 0),
            attempted: Number(value.attempted ?? 0),
            sent: Number(value.sent ?? 0),
            pending: Number(value.pending ?? 0),
            failed: Number(value.failed ?? 0),
            recovered: Number(value.recovered ?? 0),
            hasMore: value.hasMore === true,
          };

          // Keep idle five-minute sweeps out of routine logs; failures above
          // are still logged, and any sweep that finds work remains observable.
          const hasActivity = metrics.scanned > 0
            || metrics.attempted > 0
            || metrics.sent > 0
            || metrics.pending > 0
            || metrics.failed > 0
            || metrics.recovered > 0
            || metrics.hasMore;

          if (hasActivity) {
            console.info("[Scheduled Push delivery retries]", {
              cron: controller.cron,
              scheduledAt: scheduledAt.toISOString(),
              ...metrics,
            });
          }
        } else if (name === "merchant family discount reminders") {
          const value = result.value && typeof result.value === "object" ? result.value as Record<string, unknown> : {};
          const metrics = { created: Number(value.created ?? 0), attempted: Number(value.attempted ?? 0), sent: Number(value.sent ?? 0), failed: Number(value.failed ?? 0) };
          if (metrics.created || metrics.attempted || metrics.sent || metrics.failed) {
            console.info("[Scheduled merchant family discount reminders]", { cron: controller.cron, scheduledAt: scheduledAt.toISOString(), ...metrics });
          }
        } else {
          console.info(`[Scheduled ${name}]`, result.value);
        }
      });
    })().catch((error) => {
      console.error("[Scheduled maintenance] failed", error);
    }));
  },
};
