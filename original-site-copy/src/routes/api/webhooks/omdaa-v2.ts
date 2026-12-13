import { createFileRoute } from "@tanstack/react-router";
import {
  omdaaWebhookV2PayloadFingerprint,
  parseOmdaaWebhookV2Payload,
  diagnoseOmdaaWebhookV2Signature,
  verifyOmdaaWebhookV2SessionToken,
  isOmdaaIncomingMessageEvent,
  getOmdaaWebhookV2PayloadDiagnostics,
} from "@/lib/omdaa-webhook-v2.server";
import { getOmdaaWebhookEventsQueue } from "@/lib/push-queue-runtime.server";

const MAX_BODY_BYTES = 256_000;

function json(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, { status });
}

function methodNotAllowed(): Response {
  return Response.json({ error: "Method not allowed" }, { status: 405, headers: { Allow: "POST" } });
}

function providerMessageId(data: Record<string, unknown>): string | null {
  const nested = data.message && typeof data.message === "object" && !Array.isArray(data.message)
    ? data.message as Record<string, unknown> : {};
  const nestedKey = nested.key && typeof nested.key === "object" && !Array.isArray(nested.key)
    ? nested.key as Record<string, unknown> : {};
  const value = data.id ?? data.messageId ?? nested.messageId ?? nestedKey.id;
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 200) : null;
}

export const Route = createFileRoute("/api/webhooks/omdaa-v2")({
  server: {
    handlers: {
      GET: methodNotAllowed,
      HEAD: methodNotAllowed,
      POST: async ({ request }) => {
        if (new URL(request.url).protocol !== "https:") {
          console.warn("[Omdaa webhook v2] rejected request", { reason: "https_required" });
          return json({ error: "HTTPS is required", code: "https_required" }, 400);
        }
        const contentLength = Number(request.headers.get("Content-Length") ?? 0);
        if (contentLength > MAX_BODY_BYTES) return json({ error: "Payload too large" }, 413);

        const secret = process.env["OMDAA_WEBHOOK_SECRET"];
        const rawBody = await request.text();
        const bodyBytes = new TextEncoder().encode(rawBody).byteLength;
        if (bodyBytes > MAX_BODY_BYTES) {
          return json({ error: "Payload too large" }, 413);
        }

        const primarySignature = request.headers.get("X-Webhook-Signature");
        const fallbackSignature = request.headers.get("X-Omdaa-Signature");
        const signature = primarySignature ?? fallbackSignature;
        const signatureHeader = primarySignature !== null
          ? "X-Webhook-Signature"
          : fallbackSignature !== null ? "X-Omdaa-Signature" : "none";
        const signatureStatus = await diagnoseOmdaaWebhookV2Signature(rawBody, signature, secret ?? "");
        const callbackSessionId = new URL(request.url).searchParams.get("omdaa_session");
        const callbackToken = new URL(request.url).searchParams.get("omdaa_token");
        const perSessionTokenValid = await verifyOmdaaWebhookV2SessionToken(
          callbackToken, callbackSessionId, secret ?? "",
        );
        if (signatureStatus !== "valid" && !perSessionTokenValid) {
          console.warn("[Omdaa webhook v2] signature rejected", {
            reason: signatureStatus,
            signatureHeader,
            signaturePresent: Boolean(signature?.trim()),
            signatureLength: signature?.trim().length ?? 0,
            bodyBytes,
            contentType: request.headers.get("Content-Type")?.split(";")[0] ?? null,
            omdaaTimestampPresent: request.headers.has("X-Omdaa-Timestamp"),
            webhookTimestampPresent: request.headers.has("X-Webhook-Timestamp"),
            algorithm: request.headers.get("X-Omdaa-Algorithm") === "sha256" ? "sha256" : "other_or_missing",
          });
          if (signatureStatus === "secret_missing") {
            return json({ error: "Webhook is not configured" }, 503);
          }
          return json({ error: "Invalid signature", code: signatureStatus }, 401);
        }

        let parsedJson: unknown;
        try { parsedJson = JSON.parse(rawBody); }
        catch {
          console.warn("[Omdaa webhook v2] rejected request", {
            reason: "invalid_json",
            contentType: request.headers.get("Content-Type")?.split(";")[0] ?? null,
            bodyBytes: new TextEncoder().encode(rawBody).byteLength,
          });
          return json({ error: "Invalid JSON", code: "invalid_json" }, 400);
        }

        const payload = parseOmdaaWebhookV2Payload(parsedJson);
        if (payload && perSessionTokenValid && callbackSessionId) {
          if (payload.sessionId && payload.sessionId !== callbackSessionId) {
            console.warn("[Omdaa webhook v2] per-session callback session mismatch", { event: payload.event });
            return json({ error: "Webhook session mismatch", code: "session_mismatch" }, 403);
          }
          payload.sessionId = callbackSessionId;
        }
        if (!payload) {
          const diagnostics = getOmdaaWebhookV2PayloadDiagnostics(parsedJson);
          console.warn("[Omdaa webhook v2] rejected request", {
            reason: "unsupported_payload",
            ...diagnostics,
          });
          return json({ error: "Invalid or unsupported Omdaa payload", code: "unsupported_payload" }, 400);
        }

        // Omdaa's dashboard test ping is signed like regular deliveries, but is not
        // a business event and must not be persisted or sent to the message queue.
        if (payload.event === "webhook.test") return json({ received: true, test: true });
        // Omdaa health probes verify endpoint availability; acknowledge without persistence.
        if (payload.event === "health.check") return json({ received: true, healthCheck: true });

        const idempotencyKey = await omdaaWebhookV2PayloadFingerprint(rawBody);
        const messageId = isOmdaaIncomingMessageEvent(payload.event) ? providerMessageId(payload.data) : null;
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const db = supabaseAdmin as any;
          const inserted = await db.from("omdaa_webhook_events_v2").insert({
            idempotency_key: idempotencyKey,
            event: payload.event,
            event_timestamp: payload.timestamp,
            user_id: payload.userId,
            session_id: payload.sessionId,
            provider_message_id: messageId,
            event_data: payload.data,
            raw_body: rawBody,
          }).select("id,processing_status").single();

          let eventRow = inserted.data;
          let duplicate = false;
          if (inserted.error?.code === "23505") {
            duplicate = true;
            let lookup = db.from("omdaa_webhook_events_v2")
              .select("id,processing_status")
              .eq("idempotency_key", idempotencyKey);
            if (messageId && payload.sessionId) {
              lookup = db.from("omdaa_webhook_events_v2")
                .select("id,processing_status")
                .in("event", ["message.incoming", "message.received"])
                .eq("session_id", payload.sessionId)
                .eq("provider_message_id", messageId);
            }
            const existing = await lookup.maybeSingle();
            if (existing.error || !existing.data) {
              console.error("[Omdaa webhook v2] duplicate lookup failed", { code: existing.error?.code || "not_found" });
              return json({ error: "Could not recover duplicate event" }, 500);
            }
            eventRow = existing.data;
          } else if (inserted.error) {
            console.error("[Omdaa webhook v2] event persistence failed", {
              event: payload.event, code: inserted.error.code || "unknown",
            });
            return json({ error: "Could not record event" }, 500);
          }

          const isSessionLifecycleEvent = payload.event === "session.connected" || payload.event === "session.disconnected";
          if ((isOmdaaIncomingMessageEvent(payload.event) || isSessionLifecycleEvent) && eventRow
            && !["replied", "ignored", "send_uncertain", "sending", "processing"].includes(eventRow.processing_status)) {
            const queue = getOmdaaWebhookEventsQueue();
            if (!queue) return json({ error: "Message processing queue is not configured" }, 503);
            await queue.send({ eventId: eventRow.id });
            const { error: queueStateError } = await db.from("omdaa_webhook_events_v2")
              .update({ processing_status: "queued" })
              .eq("id", eventRow.id)
              .in("processing_status", ["received", "failed", "queued"]);
            if (queueStateError) {
              console.error("[Omdaa webhook v2] queue state update failed", { code: queueStateError.code || "unknown" });
              return json({ error: "Message queued but state update failed" }, 500);
            }
          }
          return json({ received: true, duplicate });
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
