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
  scheduled(_controller: unknown, _env: unknown, context: { waitUntil: (promise: Promise<unknown>) => void }) {
    context.waitUntil((async () => {
      const { sendDailySubscriptionReminders, cleanupExpiredPendingApplicationPushSubscriptions } =
        await import("./lib/push.server");

      // Run independent maintenance tasks even if one fails; report failures for
      // observability without suppressing the other task.
      const results = await Promise.allSettled([
        sendDailySubscriptionReminders(),
        cleanupExpiredPendingApplicationPushSubscriptions(),
      ]);
      const [reminders, cleanup] = results;

      if (reminders.status === "rejected") {
        console.error("[Scheduled subscription reminders] failed", reminders.reason);
      }
      if (cleanup.status === "rejected") {
        console.error("[Scheduled expired Push cleanup] failed", cleanup.reason);
      } else {
        console.info("[Scheduled expired Push cleanup]", cleanup.value);
      }
    })());
  },
};