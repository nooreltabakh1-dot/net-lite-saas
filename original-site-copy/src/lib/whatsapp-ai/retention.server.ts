/**
 * Daily retention for the WhatsApp auto-reply tables.
 *
 * The merchant asked that message history not pile up: a day is enough for the
 * settings card and for blocking a provider retry, and nothing older is worth
 * keeping. The window lives in the platform settings row so it can be raised
 * without a deploy.
 */

export const DEFAULT_RETENTION_HOURS = 24;

/** The window in hours, from the settings row, falling back to one day. */
export function readRetentionHours(row: { message_retention_hours?: unknown } | null | undefined): number {
  const value = Number(row?.message_retention_hours);
  if (!Number.isFinite(value) || value < 1) return DEFAULT_RETENTION_HOURS;
  return Math.min(Math.floor(value), 24 * 365);
}

/** Everything older than this instant is removed. */
export function retentionCutoff(now: Date, hours: number): Date {
  return new Date(now.getTime() - hours * 60 * 60 * 1000);
}

export type RetentionResult = {
  hours: number;
  cutoff: string;
  removed: number;
  remaining: number;
  handoversRemoved: number;
};

/**
 * Deletes inbound message rows older than the window, plus the handover pauses
 * that have already expired. Both exist only to answer one message or pause one
 * conversation, so nothing that is still useful is removed.
 */
export async function pruneWhatsappMessages(db: any, now: Date = new Date()): Promise<RetentionResult> {
  const settings = await db
    .from("whatsapp_ai_limits")
    .select("message_retention_hours")
    .eq("id", true)
    .maybeSingle();
  if (settings.error) throw new Error("retention_settings_unreadable");

  const hours = readRetentionHours(settings.data);
  const cutoff = retentionCutoff(now, hours).toISOString();

  // The settings card shows the last message, so the newest row always stays,
  // even for a merchant who has been quiet longer than the window.
  const newest = await db
    .from("whatsapp_incoming_messages")
    .select("id")
    .order("created_at", { ascending: false })
    .limit(1);
  if (newest.error) throw new Error("retention_newest_unreadable");
  const newestId = ((newest.data ?? []) as { id: string }[])[0]?.id ?? null;

  const removeQuery = db.from("whatsapp_incoming_messages").delete().lt("created_at", cutoff);
  const removedRows = await (newestId ? removeQuery.neq("id", newestId) : removeQuery).select("id");
  if (removedRows.error) throw new Error("retention_delete_failed");

  const remainingRows = await db
    .from("whatsapp_incoming_messages")
    .select("id", { count: "exact", head: true });
  if (remainingRows.error) throw new Error("retention_count_failed");

  const handovers = await db
    .from("whatsapp_ai_handovers")
    .delete()
    .lt("paused_until", cutoff)
    .select("id");
  if (handovers.error) throw new Error("retention_handover_delete_failed");

  return {
    hours,
    cutoff,
    removed: Array.isArray(removedRows.data) ? removedRows.data.length : 0,
    remaining: Number(remainingRows.count ?? 0),
    handoversRemoved: Array.isArray(handovers.data) ? handovers.data.length : 0,
  };
}
