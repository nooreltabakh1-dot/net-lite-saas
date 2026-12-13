import { createFileRoute } from "@tanstack/react-router";
import {
  omdaaWebhookV2PayloadFingerprint,
  parseOmdaaWebhookV2Payload,
  diagnoseOmdaaWebhookV2Signatures,
  diagnoseOmdaaWebhookV2Timestamp,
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
  const value = data.id ?? data.messageId ?? nested.messageId ?? nested.id ?? nestedKey.id;
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 200) : null;
}


function payloadShapeDiagnostics(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const body = value as Record<string, unknown>;
  const data = body.data && typeof body.data === "object" && !Array.isArray(body.data) ? body.data as Record<string, unknown> : body;
  const message = data.message && typeof data.message === "object" && !Array.isArray(data.message) ? data.message as Record<string, unknown> : {};
  const key = message.key && typeof message.key === "object" && !Array.isArray(message.key) ? message.key as Record<string, unknown> : {};
  const content = message.content && typeof message.content === "object" && !Array.isArray(message.content) ? message.content as Record<string, unknown> : {};
  const wireMessage = message.message && typeof message.message === "object" && !Array.isArray(message.message) ? message.message as Record<string, unknown> : {};
  const extendedText = wireMessage.extendedTextMessage && typeof wireMessage.extendedTextMessage === "object" && !Array.isArray(wireMessage.extendedTextMessage) ? wireMessage.extendedTextMessage as Record<string, unknown> : {};
  const hasText = [data.message, data.body, data.text, message.text, message.body, message.conversation, content.text, wireMessage.conversation, extendedText.text].some((item) => typeof item === "string" && item.trim().length > 0);
  const fromMe = data.fromMe ?? message.fromMe ?? key.fromMe;
  const sessionSource = typeof body.sessionId === "string" && body.sessionId.trim()
    ? "root"
    : typeof data.sessionId === "string" && data.sessionId.trim()
      ? "data"
      : typeof body.instance === "string" && body.instance.trim()
        ? "root_instance"
        : typeof data.instance === "string" && data.instance.trim()
          ? "data_instance"
          : "missing";
  return {
    payload_root_keys: Object.keys(body).sort().slice(0, 40),
    payload_data_keys: Object.keys(data).sort().slice(0, 40),
    session_id_source: sessionSource,
    message_id_present: Boolean(data.id ?? data.messageId ?? message.messageId ?? message.id ?? key.id),
    sender_present: Boolean(data.senderNumber ?? data.from ?? message.senderNumber ?? message.from ?? key.remoteJidAlt ?? key.remoteJid),
    message_text_present: hasText,
    from_me_status: fromMe === true ? "true" : fromMe === false ? "false" : fromMe == null ? "missing" : "other",
    message_shape: typeof data.message === "string" ? "plain_text" : Object.keys(wireMessage).length ? "baileys_wire" : Object.keys(message).length ? "nested_object" : "other_or_missing",
  };
}

function payloadMessageDiagnostics(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const body = value as Record<string, unknown>;
  const data = body.data && typeof body.data === "object" && !Array.isArray(body.data)
    ? body.data as Record<string, unknown> : body;
  const message = data.message && typeof data.message === "object" && !Array.isArray(data.message)
    ? data.message as Record<string, unknown> : {};
  const key = message.key && typeof message.key === "object" && !Array.isArray(message.key)
    ? message.key as Record<string, unknown> : {};
  const content = message.content && typeof message.content === "object" && !Array.isArray(message.content)
    ? message.content as Record<string, unknown> : {};
  const wire = message.message && typeof message.message === "object" && !Array.isArray(message.message)
    ? message.message as Record<string, unknown> : {};
  const extended = wire.extendedTextMessage && typeof wire.extendedTextMessage === "object" && !Array.isArray(wire.extendedTextMessage)
    ? wire.extendedTextMessage as Record<string, unknown> : {};
  const candidates = [data.message, data.body, data.text, data.caption, message.text, message.body,
    message.conversation, message.caption, content.text, content.caption, wire.conversation,
    extended.text, wire.imageMessage && typeof wire.imageMessage === "object" ? (wire.imageMessage as Record<string, unknown>).caption : null];
  const rawText = candidates.find((item) => typeof item === "string" && item.trim().length > 0);
  const preview = typeof rawText === "string"
    ? rawText.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, 280)
    : null;
  const sender = [data.senderNumber, data.from, message.senderNumber, message.from, key.remoteJidAlt, key.remoteJid]
    .find((item) => typeof item === "string" && item.trim());
  const senderDigits = typeof sender === "string" ? sender.replace(/\D/g, "") : "";
  const maskedSender = senderDigits.length >= 4 ? `••••${senderDigits.slice(-4)}` : null;
  const messageType = typeof data.message === "string" || typeof data.text === "string" ||
    typeof message.conversation === "string" || typeof extended.text === "string" ? "text"
    : Object.keys(wire).length ? Object.keys(wire)[0]!
    : Object.keys(content).length ? Object.keys(content)[0]!
    : typeof message.type === "string" ? message.type
    : typeof data.type === "string" ? data.type : "unknown";
  return {
    message_preview: preview,
    message_type: messageType.slice(0, 80),
    sender_masked: maskedSender,
    provider_message_id: providerMessageId(data),
  };
}

function diagnoseTimestampHeaders(headers: Headers) {
  const candidates = [
    { value: headers.get("X-Webhook-Timestamp"), source: "X-Webhook-Timestamp" },
    { value: headers.get("X-Omdaa-Timestamp"), source: "X-Omdaa-Timestamp" },
  ].filter((item) => Boolean(item.value?.trim()));
  if (!candidates.length) return { status: "missing" as const, source: null, ageSeconds: null };
  const checked = candidates.map((item) => ({ ...item, result: diagnoseOmdaaWebhookV2Timestamp(item.value) }));
  const accepted = checked.find((item) => item.result.status === "valid");
  const chosen = accepted ?? checked[0]!;
  return { status: chosen.result.status, source: chosen.source, ageSeconds: chosen.result.ageSeconds };
}

async function createWebhookDiagnostic(bodyBytes: number | null): Promise<number | null> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
    const { data, error } = await db.from("omdaa_webhook_diagnostics")
      .insert({ body_bytes: bodyBytes })
      .select("id").single();
    if (error) {
      console.error("[Omdaa webhook v2] diagnostic insert failed", { code: error.code || "unknown" });
      return null;
    }
    if (Number(data?.id) > 0 && Number(data.id) % 50 === 0) {
      const cutoff = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
      await db.from("omdaa_webhook_diagnostics").delete().lt("received_at", cutoff);
    }
    return typeof data?.id === "number" ? data.id : null;
  } catch {
    console.error("[Omdaa webhook v2] diagnostic insert unavailable");
    return null;
  }
}

async function updateWebhookDiagnostic(id: number | null, values: Record<string, unknown>): Promise<void> {
  if (id === null) return;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await (supabaseAdmin as any).from("omdaa_webhook_diagnostics")
      .update(values).eq("id", id);
    if (error) console.error("[Omdaa webhook v2] diagnostic update failed", { code: error.code || "unknown" });
  } catch {
    console.error("[Omdaa webhook v2] diagnostic update unavailable");
  }
}

function outerSessionId(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const data = body.data && typeof body.data === "object" && !Array.isArray(body.data)
    ? body.data as Record<string, unknown> : {};
  const candidate = body.sessionId ?? data.sessionId ?? body.instance ?? data.instance;
  return typeof candidate === "string" && candidate.trim() ? candidate.trim().slice(0, 200) : null;
}

async function matchDiagnosticSession(id: number | null, sessionId: string | null, verified = true): Promise<void> {
  if (id === null) return;
  if (!sessionId) {
    await updateWebhookDiagnostic(id, { has_session_id: false, session_match_status: verified ? "missing" : "unverified_missing" });
    return;
  }
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await (supabaseAdmin as any).from("tenant_whatsapp_sessions")
      .select("tenant_id").eq("omdaa_session_id", sessionId).maybeSingle();
    if (error) {
      await updateWebhookDiagnostic(id, { has_session_id: true, session_match_status: verified ? "lookup_failed" : "unverified_lookup_failed" });
      return;
    }
    await updateWebhookDiagnostic(id, {
      has_session_id: true,
      session_tenant_id: data?.tenant_id ?? null,
      session_match_status: data?.tenant_id ? verified ? "matched" : "unverified_matched" : verified ? "unknown" : "unverified_unknown",
    });
  } catch {
    await updateWebhookDiagnostic(id, { has_session_id: true, session_match_status: verified ? "lookup_failed" : "unverified_lookup_failed" });
  }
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
        // This route is dedicated to Omdaa. Record every POST attempt, including
        // requests missing both signature headers and an Omdaa User-Agent, so
        // rejected deliveries cannot disappear from the diagnostics panel.
        const diagnosticId = await createWebhookDiagnostic(
          Number.isFinite(contentLength) && contentLength > 0 ? contentLength : null,
        );
        if (contentLength > MAX_BODY_BYTES) {
          await updateWebhookDiagnostic(diagnosticId, { response_status: 413, error_code: "payload_too_large" });
          return json({ error: "Payload too large" }, 413);
        }

        const secret = process.env["OMDAA_WEBHOOK_SECRET"]?.trim();
        // Verify exact bytes received on the wire; decoding/re-encoding can change a UTF-8 BOM.
        const rawBodyBytes = new Uint8Array(await request.arrayBuffer());
        const bodyBytes = rawBodyBytes.byteLength;
        const rawBody = new TextDecoder("utf-8").decode(rawBodyBytes);
        await updateWebhookDiagnostic(diagnosticId, { body_bytes: bodyBytes });
        if (bodyBytes > MAX_BODY_BYTES) {
          await updateWebhookDiagnostic(diagnosticId, { response_status: 413, error_code: "payload_too_large" });
          return json({ error: "Payload too large" }, 413);
        }

        const primarySignature = request.headers.get("X-Webhook-Signature");
        const fallbackSignature = request.headers.get("X-Omdaa-Signature");
        const signatureCheck = await diagnoseOmdaaWebhookV2Signatures(rawBodyBytes, primarySignature, fallbackSignature, secret ?? "");
        const signatureStatus = signatureCheck.status;
        const timestampCheck = diagnoseTimestampHeaders(request.headers);
        if (signatureStatus !== "valid") {
          let unverifiedJson: unknown = null;
          let unverifiedJsonParsed = false;
          try { unverifiedJson = JSON.parse(rawBody); unverifiedJsonParsed = true; } catch { /* metadata only; never process unverified content */ }
          const unverifiedDiagnostics = getOmdaaWebhookV2PayloadDiagnostics(unverifiedJson);
          const unverifiedSessionId = outerSessionId(unverifiedJson);
          await updateWebhookDiagnostic(diagnosticId, {
            signature_status: signatureStatus,
            primary_signature_status: signatureCheck.primaryStatus,
            fallback_signature_status: signatureCheck.fallbackStatus,
            signature_header_used: null,
            timestamp_status: timestampCheck.status === "missing" ? "timestamp_missing" : "not_checked_untrusted",
            timestamp_source: timestampCheck.source,
            payload_status: unverifiedJsonParsed ? "unverified" : "unverified_invalid_json",
            event_name: unverifiedDiagnostics.eventName,
            response_status: signatureStatus === "secret_missing" ? 503 : 401,
            error_code: signatureStatus,
            ...payloadShapeDiagnostics(unverifiedJson),
          });
          await matchDiagnosticSession(diagnosticId, unverifiedSessionId, false);
          console.warn("[Omdaa webhook v2] signature rejected", {
            reason: signatureStatus,
            primarySignatureStatus: signatureCheck.primaryStatus,
            fallbackSignatureStatus: signatureCheck.fallbackStatus,
            primarySignaturePresent: Boolean(primarySignature?.trim()),
            fallbackSignaturePresent: Boolean(fallbackSignature?.trim()),
            bodyBytes,
            contentType: request.headers.get("Content-Type")?.split(";")[0] ?? null,
            timestampHeaderPresent: timestampCheck.status !== "missing",
            algorithm: request.headers.get("X-Omdaa-Algorithm") === "sha256" ? "sha256" : "other_or_missing",
          });
          if (signatureStatus === "secret_missing") return json({ error: "Webhook is not configured" }, 503);
          return json({ error: "Invalid signature", code: signatureStatus }, 401);
        }

        await updateWebhookDiagnostic(diagnosticId, {
          signature_status: "valid",
          primary_signature_status: signatureCheck.primaryStatus,
          fallback_signature_status: signatureCheck.fallbackStatus,
          signature_header_used: signatureCheck.acceptedHeader,
          timestamp_status: "timestamp_" + timestampCheck.status,
          timestamp_source: timestampCheck.source,
          timestamp_age_seconds: timestampCheck.ageSeconds,
        });
        if (timestampCheck.status !== "valid") {
          const timestampError = "timestamp_" + timestampCheck.status;
          await updateWebhookDiagnostic(diagnosticId, { response_status: 401, error_code: timestampError });
          console.warn("[Omdaa webhook v2] timestamp rejected", {
            reason: timestampCheck.status,
            timestampSource: timestampCheck.source,
            timestampAgeSeconds: timestampCheck.ageSeconds,
          });
          return json({ error: "Invalid or expired webhook timestamp", code: timestampError }, 401);
        }
        let parsedJson: unknown;
        try { parsedJson = JSON.parse(rawBody); }
        catch {
          await updateWebhookDiagnostic(diagnosticId, {
            signature_status: "valid", payload_status: "invalid_json",
            response_status: 400, error_code: "invalid_json",
          });
          console.warn("[Omdaa webhook v2] rejected request", {
            reason: "invalid_json",
            contentType: request.headers.get("Content-Type")?.split(";")[0] ?? null,
            bodyBytes: new TextEncoder().encode(rawBody).byteLength,
          });
          return json({ error: "Invalid JSON", code: "invalid_json" }, 400);
        }

        // Only expose a short message preview after signature and timestamp verification.
        await updateWebhookDiagnostic(diagnosticId, payloadMessageDiagnostics(parsedJson));

        const payload = parseOmdaaWebhookV2Payload(parsedJson);
        if (!payload) {
          const diagnostics = getOmdaaWebhookV2PayloadDiagnostics(parsedJson);
          const diagnosticSession = outerSessionId(parsedJson);
          // Authenticated but unsupported events are acknowledged, never processed,
          // so provider retries cannot escalate into a webhook circuit-breaker shutdown.
          await updateWebhookDiagnostic(diagnosticId, {
            signature_status: "valid",
            payload_status: "unsupported_payload",
            event_name: diagnostics.eventName,
            response_status: 200,
            error_code: "unsupported_payload_acknowledged",
          });
          await matchDiagnosticSession(diagnosticId, diagnosticSession);
          console.warn("[Omdaa webhook v2] authenticated unsupported payload acknowledged", {
            reason: "unsupported_payload",
            ...diagnostics,
          });
          return json({ received: true, processed: false, reason: "unsupported_payload" });
        }

        await updateWebhookDiagnostic(diagnosticId, {
          signature_status: "valid",
          payload_status: "parsed",
          event_name: payload.event,
          is_test_event: payload.event === "webhook.test" || payload.event === "health.check",
          ...payloadShapeDiagnostics(parsedJson),
        });
        await matchDiagnosticSession(diagnosticId, payload.sessionId);

        // Omdaa's dashboard test ping is signed like regular deliveries, but is not
        // a business event and must not be persisted or sent to the message queue.
        if (payload.event === "webhook.test") {
          await updateWebhookDiagnostic(diagnosticId, { persistence_status: "not_required", queue_status: "not_required", response_status: 200 });
          return json({ received: true, test: true });
        }
        // Omdaa health probes verify endpoint availability; acknowledge without persistence.
        if (payload.event === "health.check") {
          await updateWebhookDiagnostic(diagnosticId, { persistence_status: "not_required", queue_status: "not_required", response_status: 200 });
          return json({ received: true, healthCheck: true });
        }

        const idempotencyKey = await omdaaWebhookV2PayloadFingerprint(rawBodyBytes);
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
              await updateWebhookDiagnostic(diagnosticId, { persistence_status: "failed", response_status: 500, error_code: "duplicate_lookup_failed" });
              return json({ error: "Could not recover duplicate event" }, 500);
            }
            eventRow = existing.data;
          } else if (inserted.error) {
            console.error("[Omdaa webhook v2] event persistence failed", {
              event: payload.event, code: inserted.error.code || "unknown",
            });
            await updateWebhookDiagnostic(diagnosticId, { persistence_status: "failed", response_status: 500, error_code: "event_persistence_failed" });
            return json({ error: "Could not record event" }, 500);
          }

          await updateWebhookDiagnostic(diagnosticId, { persistence_status: duplicate ? "duplicate" : "saved" });
          const isSessionLifecycleEvent = payload.event === "session.connected" || payload.event === "session.disconnected";
          if ((isOmdaaIncomingMessageEvent(payload.event) || isSessionLifecycleEvent) && eventRow
            && !["replied", "ignored", "send_uncertain", "sending", "processing"].includes(eventRow.processing_status)) {
            const queue = getOmdaaWebhookEventsQueue();
            if (!queue) {
              await updateWebhookDiagnostic(diagnosticId, { queue_status: "failed", response_status: 503, error_code: "queue_not_configured" });
              return json({ error: "Message processing queue is not configured" }, 503);
            }
            // The event is already durable in Supabase. If queue delivery is temporarily
            // unavailable, acknowledge the provider and let the scheduled recovery sweep
            // enqueue this still-"received" row. Returning 5xx here can trip Omdaa's
            // circuit breaker even though we have safely retained the event.
            try {
              await queue.send({ eventId: eventRow.id });
            } catch (queueError) {
              console.error("[Omdaa webhook v2] queue delivery deferred to recovery", {
                errorName: queueError instanceof Error ? queueError.name : "UnknownError",
              });
              await updateWebhookDiagnostic(diagnosticId, {
                queue_status: "deferred_recovery",
                response_status: 200,
                error_code: "queue_send_deferred",
              });
              return json({ received: true, queued: false, deferred: true, duplicate });
            }

            await updateWebhookDiagnostic(diagnosticId, { queue_status: "queued" });
            const { error: queueStateError } = await db.from("omdaa_webhook_events_v2")
              .update({ processing_status: "queued" })
              .eq("id", eventRow.id)
              .in("processing_status", ["received", "failed", "queued"]);
            if (queueStateError) {
              // Queue delivery already succeeded. The consumer can process the durable
              // row even if this bookkeeping update fails; do not provoke provider retries.
              console.error("[Omdaa webhook v2] queue state update failed after enqueue", {
                code: queueStateError.code || "unknown",
              });
              await updateWebhookDiagnostic(diagnosticId, {
                queue_status: "queued_state_update_failed",
                response_status: 200,
                error_code: "queue_state_update_failed",
              });
              return json({ received: true, queued: true, duplicate });
            }
          }
          await updateWebhookDiagnostic(diagnosticId, {
            persistence_status: duplicate ? "duplicate" : "saved",
            response_status: 200,
          });
          return json({ received: true, duplicate });
        } catch (error) {
          await updateWebhookDiagnostic(diagnosticId, { queue_status: "failed", response_status: 500, error_code: "receiver_failed" });
          console.error("[Omdaa webhook v2] receiver failed", {
            message: error instanceof Error ? error.message : "unknown",
          });
          return json({ error: "Webhook processing failed" }, 500);
        }
      },
    },
  },
});
