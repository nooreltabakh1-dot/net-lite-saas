import { createFileRoute } from "@tanstack/react-router";
import {
  omdaaWebhookV2PayloadFingerprint,
  parseOmdaaWebhookV2Payload,
  verifyOmdaaWebhookV2Signature,
} from "@/lib/omdaa-webhook-v2.server";

const MAX_BODY_BYTES = 256_000;

function json(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, { status });
}

function methodNotAllowed(): Response {
  return Response.json(
    { error: "Method not allowed" },
    { status: 405, headers: { Allow: "POST" } },
  );
}

export const Route = createFileRoute("/api/webhooks/omdaa-v2")({
  server: {
    handlers: {
      GET: methodNotAllowed,
      HEAD: methodNotAllowed,
      POST: async ({ request }) => {
        if (new URL(request.url).protocol !== "https:") {
          return json({ error: "HTTPS is required" }, 400);
        }

        const contentLength = Number(request.headers.get("Content-Length") ?? 0);
        if (contentLength > MAX_BODY_BYTES) return json({ error: "Payload too large" }, 413);

        const secret = process.env["OMDAA_WEBHOOK_SECRET"];
        if (!secret) return json({ error: "Webhook is not configured" }, 503);

        // Read once; signature verification must use the exact raw request body.
        const rawBody = await request.text();
        if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
          return json({ error: "Payload too large" }, 413);
        }

        const suppliedSignature = request.headers.get("X-Omdaa-Signature");
        if (!(await verifyOmdaaWebhookV2Signature(rawBody, suppliedSignature, secret))) {
          return json({ error: "Invalid signature" }, 401);
        }

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(rawBody);
        } catch {
          return json({ error: "Invalid JSON" }, 400);
        }

        const payload = parseOmdaaWebhookV2Payload(parsedJson);
        if (!payload) return json({ error: "Invalid or unsupported Omdaa payload" }, 400);

        // No provider event ID is present in the supplied samples; fingerprint exact bytes.
        const idempotencyKey = await omdaaWebhookV2PayloadFingerprint(rawBody);

        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { error } = await (supabaseAdmin as any)
            .from("omdaa_webhook_events_v2")
            .insert({
              idempotency_key: idempotencyKey,
              event: payload.event,
              event_timestamp: payload.timestamp,
              user_id: payload.userId,
              session_id: payload.sessionId,
              event_data: payload.body,
              raw_body: rawBody,
            });

          if (error?.code === "23505") {
            return json({ received: true, duplicate: true });
          }
          if (error) {
            console.error("[Omdaa webhook v2] event persistence failed", {
              event: payload.event,
              code: error.code || "unknown",
            });
            return json({ error: "Could not record event" }, 500);
          }

          // AI processing remains separate until the tenant/session mapping and send API are verified.
          return json({ received: true });
        } catch (error) {
          console.error("[Omdaa webhook v2] receiver failed", {
            message: error instanceof Error ? error.message : "unknown",
          });
          return json({ error: "Webhook processing failed" }, 500);
        }
      },
    },
  },
});
