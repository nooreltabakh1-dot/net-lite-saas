import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";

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
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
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
export default {
  async fetch(request: Request, options?: unknown) {
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, options);
      return await normalizeCatastrophicSsrResponse(response);
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
  scheduled(controller: { cron: string; scheduledTime: number }, _env: unknown, context: { waitUntil: (promise: Promise<unknown>) => void }) {
    context.waitUntil((async () => {
      const {
        retryPendingPushNotifications,
        issueScheduledRenewalInvoicesAndDispatchPush,
        sendDailySubscriptionReminders,
        cleanupExpiredPendingApplicationPushSubscriptions,
      } = await import("./lib/push.server");

      // Keep the existing daily maintenance cadence at 06:00 UTC (08:00 Cairo)
      // while running bounded Push retries every 15 minutes.
      const scheduledAt = new Date(controller.scheduledTime);
      const isDailyMaintenance = scheduledAt.getUTCHours() === 6 && scheduledAt.getUTCMinutes() === 0;
      const jobs: Array<{ name: string; run: () => Promise<unknown> }> = [
        { name: "Push delivery retries", run: retryPendingPushNotifications },
      ];
      if (isDailyMaintenance) {
        jobs.push(
          { name: "scheduled renewal invoices", run: issueScheduledRenewalInvoicesAndDispatchPush },
          { name: "subscription reminders", run: sendDailySubscriptionReminders },
          { name: "expired Push cleanup", run: cleanupExpiredPendingApplicationPushSubscriptions },
        );
      }

      // A failed retry sweep must never suppress the independent daily jobs.
      const results = await Promise.allSettled(jobs.map((job) => job.run()));
      results.forEach((result, index) => {
        const name = jobs[index].name;
        if (result.status === "rejected") {
          console.error(`[Scheduled ${name}] failed`, result.reason);
        } else if (name !== "Push delivery retries" || (
          !!result.value && typeof result.value === "object" &&
          ("scanned" in result.value) &&
          Number((result.value as { scanned: number }).scanned) > 0
        )) {
          console.info(`[Scheduled ${name}]`, result.value);
        }
      });
    })().catch((error) => {
      console.error("[Scheduled maintenance] failed", error);
    }));
  },
};