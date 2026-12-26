import { createFileRoute } from "@tanstack/react-router";

/** Omdaa payloads are small; anything larger is not a message delivery. */
const MAX_BODY_BYTES = 64 * 1024;

/**
 * The shape of a delivery body: key names and nesting, never values. It is what
 * makes an unknown event identifiable in the log without recording anything a
 * customer wrote.
 */
function describeBody(payload: unknown): string {
  const shape = (value: unknown, depth: number): string => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return typeof value;
    if (depth >= 2) return "object";
    const inner = value as Record<string, unknown>;
    const keys = Object.keys(inner)
      .slice(0, 10)
      .map((key) => `${key}:${shape(inner[key], depth + 1)}`);
    return `{${keys.join(",")}}`;
  };
  return shape(payload, 0).slice(0, 300);
}

function json(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

/**
 * Receives Omdaa account webhook deliveries.
 *
 * Order of work: verify the signature over the exact bytes, parse the message,
 * resolve the merchant from the outer session id alone, apply the guard rules,
 * then record the message under a per-merchant dedupe key before any AI work.
 * Every lookup is scoped by that session id, so one merchant's session can
 * never resolve to another merchant's settings or key.
 */
export const Route = createFileRoute("/api/webhooks/omdaa")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env["OMDAA_WEBHOOK_SECRET"];
        if (!secret) {
          // Refuse rather than accept unsigned deliveries while misconfigured.
          console.error("[WhatsApp webhook] rejected", "webhook_not_configured");
          return json({ error: "webhook_not_configured" }, 503);
        }

        const declaredLength = Number(request.headers.get("content-length") ?? 0);
        if (declaredLength > MAX_BODY_BYTES) return json({ error: "body_too_large" }, 413);

        let rawBody = "";
        try {
          rawBody = await request.text();
        } catch {
          return json({ error: "body_unreadable" }, 400);
        }
        if (rawBody.length > MAX_BODY_BYTES) return json({ error: "body_too_large" }, 413);

        const { verifyOmdaaSignature, timestampWithinTolerance } = await import("@/lib/whatsapp-ai/signature");
        const signature = request.headers.get("x-webhook-signature") ?? request.headers.get("x-omdaa-signature");
        if (!(await verifyOmdaaSignature(rawBody, signature, secret))) {
          console.error("[WhatsApp webhook] rejected", signature ? "invalid_signature" : "signature_missing");
          return json({ error: "invalid_signature" }, 401);
        }
        if (!timestampWithinTolerance(request.headers.get("x-webhook-timestamp"))) {
          return json({ error: "stale_delivery" }, 401);
        }

        let payload: unknown;
        try {
          payload = JSON.parse(rawBody);
        } catch {
          return json({ error: "invalid_json" }, 400);
        }

        // Every delivery is named before it is judged. The provider's catalogue
        // is listed in events.ts: a known event is either a message we answer or
        // one we drop on purpose and say so, and an unknown one is logged with
        // its own name and body shape. Nothing is acknowledged without a trace.
        const { classifyEvent, eventNameOf } = await import("@/lib/whatsapp-ai/events");
        const delivery = classifyEvent(eventNameOf(payload));
        const bodyShape = describeBody(payload);
        if (!delivery.known) {
          console.error(
            "[WhatsApp webhook] UNHANDLED EVENT",
            JSON.stringify({ event: delivery.name, folded: delivery.folded, shape: bodyShape }),
          );
          return json({ ok: true, ignored: "unhandled_event" });
        }
        if (delivery.action === "ignored") {
          console.info("[WhatsApp webhook] acknowledged", delivery.name, delivery.reason);
          return json({ ok: true, ignored: delivery.reason });
        }

        const { parseOmdaaEvent, decideInbound, conversationKey, aiEnabledForSections } = await import("@/lib/whatsapp-ai/inbound");
        const message = parseOmdaaEvent(payload);
        if (!message) {
          // A message event we could not read: named, so a payload change shows
          // up in the log instead of becoming a bot that answers nothing.
          console.error(
            "[WhatsApp webhook] message event unreadable",
            JSON.stringify({ event: delivery.name, shape: bodyShape }),
          );
          return json({ ok: true, ignored: "unreadable_message_event" });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const db = supabaseAdmin as any;

        // Sessions the platform runs for its own notifications sit on the same
        // number as the merchant's own session and receive a copy of every
        // message. They are skipped on purpose and by name, so they stop
        // showing up as an unknown session and stop doubling every delivery.
        const platformSession = await db
          .from("whatsapp_ignored_sessions")
          .select("reason")
          .eq("session_id", message.sessionId)
          .maybeSingle();
        if (!platformSession.error && platformSession.data) {
          const reason = String(platformSession.data.reason || "platform_session");
          console.info("[WhatsApp webhook] ignored", reason);
          return json({ ok: true, ignored: reason });
        }

        const connection = await db
          .from("account_whatsapp_connections")
          .select("id,connection_status,connected_phone")
          .eq("omdaa_session_id", message.sessionId)
          .maybeSingle();
        if (connection.error) {
          console.error("[WhatsApp webhook] session lookup failed");
          return json({ error: "lookup_failed" }, 500);
        }
        if (!connection.data) {
          // The session id is opaque, not a phone number; a short prefix is
          // enough to tell which unconnected session delivered the message.
          console.info("[WhatsApp webhook] ignored", "unknown_session", String(message.sessionId).slice(0, 12));
          return json({ ok: true, ignored: "unknown_session" });
        }
        if (connection.data.connection_status !== "connected") {
          console.info("[WhatsApp webhook] ignored", "session_not_connected");
          return json({ ok: true, ignored: "session_not_connected" });
        }

        const assignments = await db
          .from("tenant_whatsapp_connection_assignments")
          .select("tenant_id,account_owner_id")
          .eq("connection_id", connection.data.id);
        if (assignments.error) {
          console.error("[WhatsApp webhook] assignment lookup failed");
          return json({ error: "lookup_failed" }, 500);
        }
        const rows = (assignments.data ?? []) as { tenant_id: string; account_owner_id: string | null }[];
        // The number decides the section: every section assigned to it answers
        // together, and the same section can hold more than one assignment row.
        const sections = [...new Set(rows.map((row) => row.tenant_id))];
        if (!sections.length) {
          console.info("[WhatsApp webhook] ignored", "unassigned_session");
          return json({ ok: true, ignored: "unassigned_session" });
        }
        // Two merchants on one number would mix two businesses' data; one
        // merchant's own sections are answered as one voice.
        const owners = [
          ...new Set(rows.map((row) => String(row.account_owner_id ?? "")).filter(Boolean)),
        ];
        const mixedMerchants = sections.length > 1 && owners.length > 1;
        const tenantId = sections[0];

        // The switch is the merchant's one control. A number serving several of
        // his own sections answers when he has turned it on for any of them.
        const settings = await db
          .from("tenant_whatsapp_ai_settings")
          .select("tenant_id,enabled")
          .in("tenant_id", sections);
        if (settings.error) {
          console.error("[WhatsApp webhook] AI switch lookup failed");
          return json({ error: "lookup_failed" }, 500);
        }
        // Every section on this number must have the switch on: a number that
        // answered because one of several sections was on replied for a merchant
        // who had turned it off in the section he was looking at.
        const aiEnabled = aiEnabledForSections(
          (settings.data ?? []) as { tenant_id: string; enabled: boolean }[],
          sections,
        );

        // Omdaa reports the bot's own reply back as a message from the merchant.
        // The guard can only recognise it with the replies it sent, so they are
        // read here; without them every answer paused the customer for 30 minutes.
        let recentOwnReplies: string[] = [];
        if (message.fromMe) {
          // The echo does not always carry the customer's number - sometimes it
          // carries an internal id - so the match is by text across the sections
          // on this number, not by the number the echo claims.
          //
          // Rows are read by reply text, not by status: a reply is written to the
          // row before it is sent, because the echo arrives within milliseconds
          // and a row still marked "processing" is exactly what it has to match.
          const sent = await db
            .from("whatsapp_incoming_messages")
            .select("reply_body")
            .in("tenant_id", sections)
            .not("reply_body", "is", null)
            .gte("created_at", new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString())
            .order("created_at", { ascending: false })
            .limit(20);
          if (sent.error) {
            console.error("[WhatsApp webhook] reply history read failed");
          } else {
            recentOwnReplies = ((sent.data ?? []) as { reply_body: string | null }[])
              .map((row) => String(row.reply_body ?? ""))
              .filter(Boolean);
          }
        }

        const decision = decideInbound(message, {
          connectedPhone: String(connection.data.connected_phone ?? ""),
          aiEnabled,
          mixedMerchants,
          recentOwnReplies,
        });

        if (decision.action === "ignore") {
          // "malformed" covers two different things: a message with no sender
          // or id, and a message with no text (media, a reaction, a type the
          // bot does not read). Naming which one it was is the difference
          // between a dropped message nobody can explain and one line that
          // says why.
          const detail =
            decision.reason === "malformed"
              ? JSON.stringify({
                  event: message.event,
                  text: message.text ? "present" : "empty",
                  from: message.from ? "present" : "missing",
                  id: message.messageId ? "present" : "missing",
                  chat: message.chatJid ? "present" : "missing",
                  // The keys and nesting of the raw body, so a message whose
                  // text is empty names the field it actually arrived in
                  // instead of needing another round of guessing.
                  shape: bodyShape,
                })
              : "";
          console.info("[WhatsApp webhook] ignored", decision.reason, "sections", sections.length, detail);
          return json({ ok: true, ignored: decision.reason });
        }

        if (decision.action === "handover") {
          // The merchant is handling this customer: pause the bot for that one
          // conversation until 30 minutes after the merchant's last message.
          // The key is the conversation, because a message the merchant sends
          // carries the merchant's own number as its sender.
          const { handoverExpiry } = await import("@/lib/whatsapp-ai/limits");
          const chatKey = conversationKey(message);
          const row = {
            tenant_id: tenantId,
            chat_id: chatKey,
            customer_number: message.from,
            paused_until: handoverExpiry().toISOString(),
            updated_at: new Date().toISOString(),
          };
          const saved = await db
            .from("whatsapp_ai_handovers")
            .upsert(row, { onConflict: "tenant_id,chat_id" });
          if (!saved.error) {
            console.info("[WhatsApp webhook] handover recorded", "chat", chatKey.slice(-4));
            return json({ ok: true, action: "handover", applied: true });
          }
          // The upsert needs a unique index on (tenant_id, chat_id). When that
          // index is missing the write fails on every single message, and the
          // pause quietly stops existing while the bot carries on answering a
          // conversation the merchant has taken over. Update-then-insert needs
          // no index, so the pause survives that.
          const updated = await db
            .from("whatsapp_ai_handovers")
            .update({
              paused_until: row.paused_until,
              customer_number: row.customer_number,
              updated_at: row.updated_at,
            })
            .eq("tenant_id", tenantId)
            .eq("chat_id", chatKey)
            .select("chat_id");
          if (!updated.error && Array.isArray(updated.data) && updated.data.length) {
            console.info("[WhatsApp webhook] handover recorded", "chat", chatKey.slice(-4));
            return json({ ok: true, action: "handover", applied: true });
          }
          const inserted = await db.from("whatsapp_ai_handovers").insert(row);
          if (inserted.error) {
            console.error(
              "[WhatsApp webhook] handover record failed",
              String(saved.error?.message ?? "").slice(0, 160),
              String(inserted.error?.message ?? "").slice(0, 160),
            );
            return json({ error: "handover_failed" }, 500);
          }
          console.info("[WhatsApp webhook] handover recorded", "chat", chatKey.slice(-4));
          return json({ ok: true, action: "handover", applied: true });
        }

        // The dedupe row is written before any AI call, so a retried webhook
        // can never answer the same customer message twice or charge twice.
        const inserted = await db.from("whatsapp_incoming_messages").insert({
          tenant_id: tenantId,
          provider_message_id: message.messageId,
          from_number: message.from,
          body: message.text,
          status: "received",
        });
        if (inserted.error?.code === "23505") return json({ ok: true, duplicate: true });
        if (inserted.error) {
          console.error("[WhatsApp webhook] inbound record failed");
          return json({ error: "record_failed" }, 500);
        }

        console.info("[WhatsApp webhook] answering", "sections", sections.length);

        // The row exists, so this delivery owns the answer. A provider retry
        // hits the duplicate branch above and never reaches the AI call.
        // The provider is answered first: writing the reply can take seconds,
        // and a webhook that answers late is a webhook the provider retries.
        const { answerInboundMessage } = await import("@/lib/whatsapp-ai/reply.server");
        const { getWorkerExecutionContext } = await import("@/lib/push-queue-runtime.server");
        const work = answerInboundMessage({
          db,
          tenantId,
          tenantIds: sections,
          chatId: conversationKey(message),
          sessionId: message.sessionId,
          customer: message.from,
          // A chat with no phone in it is answered on its chat id; anything
          // else keeps addressing the customer by number, as before.
          replyTo: message.phoneKnown ? "" : message.chatJid,
          text: message.text,
          providerMessageId: message.messageId,
        });
        const context = getWorkerExecutionContext();
        if (context?.waitUntil) {
          // Logged before the handoff as well as after it: a reply the runtime
          // drops between the two leaves the first line and no second one, which
          // is the only way to see it at all.
          console.info("[WhatsApp webhook] reply handed off");
          // The answer is written after the provider has its response, so its
          // outcome has to be logged here: without this a failed AI call or a
          // rejected send leaves no trace beyond the row.
          context.waitUntil(
            work
              .then((outcome) => {
                console.info("[WhatsApp webhook] reply finished", outcome.replied ? "sent" : outcome.reason);
              })
              .catch((error: unknown) => {
                console.error("[WhatsApp webhook] reply threw", error instanceof Error ? error.name : "unknown");
              }),
          );
          return json({ ok: true, queued: true });
        }
        // No execution context (local dev): finish inline rather than drop it.
        console.info("[WhatsApp webhook] reply handed off", "inline");
        const outcome = await work;
        return json({ ok: true, replied: outcome.replied });
      },
    },
  },
});
