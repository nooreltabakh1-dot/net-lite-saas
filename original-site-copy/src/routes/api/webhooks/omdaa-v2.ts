import { createFileRoute } from "@tanstack/react-router";

const MAX_BODY_BYTES = 256_000;
const SUPPORTED_EVENTS = new Set([
  "message.received",
  "session.connected",
  "session.disconnected",
]);

function json(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, { status });
}

function methodNotAllowed(): Response {
  return Response.json(
    { error: "Method not allowed" },
    { status: 405, headers: { Allow: "POST" } },
  );
}

function safeEqualHex(actual: string, expected: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(actual) || actual.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index++) {
    difference |= actual.toLowerCase().charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
}

async function hmacSha256Hex(secret: string, rawBody: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(rawBody),
  );
  return Array.from(new Uint8Array(signature), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function isIso8601Timestamp(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    && Number.isFinite(Date.parse(value));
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

        // Read exactly once and verify the signature against the untouched request body.
        const rawBody = await request.text();
        if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
          return json({ error: "Payload too large" }, 413);
        }

        const suppliedSignature = request.headers.get("X-Omdaa-Signature");
        if (!suppliedSignature) return json({ error: "Invalid signature" }, 401);

        const expectedSignature = await hmacSha256Hex(secret, rawBody);
        if (!safeEqualHex(suppliedSignature, expectedSignature)) {
          return json({ error: "Invalid signature" }, 401);
        }

        let envelope: unknown;
        try {
          envelope = JSON.parse(rawBody);
        } catch {
          return json({ error: "Invalid JSON" }, 400);
        }

        if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
          return json({ error: "Invalid event envelope" }, 400);
        }

        const payload = envelope as Record<string, unknown>;
        const event = payload["event"];
        const timestamp = payload["timestamp"];
        const userId = payload["userId"];
        const data = payload["data"];

        if (
          typeof event !== "string" || !SUPPORTED_EVENTS.has(event) ||
          typeof timestamp !== "string" || !isIso8601Timestamp(timestamp) ||
          typeof userId !== "string" || !userId.trim() || userId.length > 256 ||
          !data || typeof data !== "object" || Array.isArray(data)
        ) {
          return json({ error: "Invalid or unsupported event envelope" }, 400);
        }

        // The guide does not define an event ID. A SHA-256 fingerprint of the
        // exact signed raw body is therefore used as the idempotency key.
        const idempotencyKey = await sha256Hex(rawBody);

        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { error } = await (supabaseAdmin as any)
            .from("omdaa_webhook_events_v2")
            .insert({
              idempotency_key: idempotencyKey,
              event,
              event_timestamp: timestamp,
              user_id: userId,
              event_data: data,
              raw_body: rawBody,
            });

          if (error?.code === "23505") {
            return json({ received: true, duplicate: true });
          }
          if (error) {
            console.error("[Omdaa webhook v2] event persistence failed", {
              event,
              code: error.code || "unknown",
            });
            return json({ error: "Could not record event" }, 500);
          }

          // Acknowledge after durable storage. AI work is deliberately not run
          // in this request because the provider's nested message schema is undocumented.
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
