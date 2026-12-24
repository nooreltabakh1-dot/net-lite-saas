/**
 * Daily retention for the WhatsApp auto-reply tables.
 *
 * The merchant does not want the whole conversation held: three messages per
 * customer conversation are enough to follow one thing after another, and a day
 * is long enough to answer a provider retry and to fill the settings card.
 * Both numbers live in the platform settings row and in one constant here, so
 * the window can be raised without a deploy.
 */

export const DEFAULT_RETENTION_HOURS = 24;
/** Messages kept per customer conversation, newest first. */
export const KEEP_PER_CONVERSATION = 3;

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
  /** How many messages each conversation keeps; 0 when the trim could not run. */
  keep: number;
  cutoff: string;
  removed: number;
  remaining: number;
  handoversRemoved: number;
};

/**
 * Trims every conversation to its newest few messages and deletes anything
 * older than the window, plus the handover pauses that have already expired.
 *
 * The trim runs in the database in one statement: with many merchants, walking
 * conversation by conversation would be thousands of round trips a night.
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

  const trimmed = await db.rpc("prune_whatsapp_messages", {
    p_hours: hours,
    p_keep: KEEP_PER_CONVERSATION,
    p_now: now.toISOString(),
  });
  if (!trimmed.error) {
    const row = (Array.isArray(trimmed.data) ? trimmed.data[0] : trimmed.data) as
      | { removed?: unknown; remaining?: unknown; handovers_removed?: unknown }
      | null
      | undefined;
    return {
      hours,
      keep: KEEP_PER_CONVERSATION,
      cutoff,
      removed: Number(row?.removed ?? 0),
      remaining: Number(row?.remaining ?? 0),
      handoversRemoved: Number(row?.handovers_removed ?? 0),
    };
  }

  // The trim ships in a migration. Until it is applied the age window still
  // runs, so nothing piles up, and the log names the half that is missing.
  console.error("[WhatsApp AI] retention trim unavailable", String(trimmed.error?.message ?? "").slice(0, 120));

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
    keep: 0,
    cutoff,
    removed: Array.isArray(removedRows.data) ? removedRows.data.length : 0,
    remaining: Number(remainingRows.count ?? 0),
    handoversRemoved: Array.isArray(handovers.data) ? handovers.data.length : 0,
  };
}
