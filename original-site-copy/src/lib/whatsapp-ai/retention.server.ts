/**
 * Conversation retention for the WhatsApp auto-reply tables.
 *
 * A live conversation is kept whole, however long it runs, because the bot has
 * to remember what the customer already told it - a booking is collected over
 * several messages. When the customer stops replying for the idle window, the
 * whole conversation goes in one go. The window lives in the platform settings
 * row, so it can be changed without a deploy.
 */

export const DEFAULT_IDLE_MINUTES = 15;

/** The idle window in minutes, from the settings row, falling back to fifteen. */
export function readIdleMinutes(row: { conversation_idle_minutes?: unknown } | null | undefined): number {
  const value = Number(row?.conversation_idle_minutes);
  if (!Number.isFinite(value) || value < 1) return DEFAULT_IDLE_MINUTES;
  return Math.min(Math.floor(value), 7 * 24 * 60);
}

/** A conversation whose newest message is older than this is finished. */
export function idleCutoff(now: Date, minutes: number): Date {
  return new Date(now.getTime() - minutes * 60 * 1000);
}

export type RetentionResult = {
  idleMinutes: number;
  cutoff: string;
  /** Conversations removed in one go; 0 when the purge could not run in the database. */
  conversations: number;
  removed: number;
  remaining: number;
  handoversRemoved: number;
};

/**
 * Deletes every conversation that has gone quiet, whole, plus the handover
 * pauses that have already expired.
 *
 * The rule is per conversation, not per message: a conversation is alive while
 * its newest message is inside the window, and everything in it stays. The work
 * runs in the database in one statement, because walking conversations from the
 * worker would be thousands of round trips a night.
 */
export async function pruneWhatsappConversations(db: any, now: Date = new Date()): Promise<RetentionResult> {
  const settings = await db
    .from("whatsapp_ai_limits")
    .select("conversation_idle_minutes")
    .eq("id", true)
    .maybeSingle();
  if (settings.error) throw new Error("retention_settings_unreadable");

  const idleMinutes = readIdleMinutes(settings.data);
  const cutoff = idleCutoff(now, idleMinutes).toISOString();

  const pruned = await db.rpc("prune_whatsapp_conversations", {
    p_idle_minutes: idleMinutes,
    p_now: now.toISOString(),
  });
  if (!pruned.error) {
    const row = (Array.isArray(pruned.data) ? pruned.data[0] : pruned.data) as
      | { conversations?: unknown; removed?: unknown; remaining?: unknown; handovers_removed?: unknown }
      | null
      | undefined;
    return {
      idleMinutes,
      cutoff,
      conversations: Number(row?.conversations ?? 0),
      removed: Number(row?.removed ?? 0),
      remaining: Number(row?.remaining ?? 0),
      handoversRemoved: Number(row?.handovers_removed ?? 0),
    };
  }

  // The purge ships in a migration. Until it is applied this falls back to
  // dropping messages older than the window, so nothing grows without bound,
  // and the log names the half that is missing.
  console.error("[WhatsApp AI] retention purge unavailable", String(pruned.error?.message ?? "").slice(0, 120));

  const removedRows = await db.from("whatsapp_incoming_messages").delete().lt("created_at", cutoff).select("id");
  if (removedRows.error) throw new Error("retention_delete_failed");

  const remainingRows = await db.from("whatsapp_incoming_messages").select("id", { count: "exact", head: true });
  if (remainingRows.error) throw new Error("retention_count_failed");

  const handovers = await db.from("whatsapp_ai_handovers").delete().lt("paused_until", now.toISOString()).select("id");
  if (handovers.error) throw new Error("retention_handover_delete_failed");

  return {
    idleMinutes,
    cutoff,
    conversations: 0,
    removed: Array.isArray(removedRows.data) ? removedRows.data.length : 0,
    remaining: Number(remainingRows.count ?? 0),
    handoversRemoved: Array.isArray(handovers.data) ? handovers.data.length : 0,
  };
}
