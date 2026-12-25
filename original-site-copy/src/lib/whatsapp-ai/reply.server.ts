import { decryptApiKey } from "@/lib/assistant/crypto.server";
import { getTenantPremiumAccess } from "@/lib/platform-trial.server";
import { buildSystemPrompt, visiblePackages, type PromptPackage, type PromptSection } from "./prompt";
import { renewalLine } from "@/lib/price-list";
import { isWeTenantSlug } from "@/lib/rules";
import { buildPrefixNote, checkNumberAgainstSections, readNetworkPrefixes } from "./prefixes";
import { TYPING_REFRESH_MS, readPresenceSettings, showTyping } from "./presence";
import {
  burstWindowStart,
  customerBurstReached,
  dailyLimitReached,
  handoverActive,
  readLimits,
  startOfBusinessDay,
} from "./limits";

/**
 * Writes and sends the bot's answer to one customer message.
 *
 * The caller has already verified the delivery, applied the guard rules, and
 * written the dedupe row, so this runs at most once per provider message id.
 * Every read is scoped to the merchant resolved from the webhook's session id:
 * the section's own settings, its owner's encrypted Gemini key, and its own
 * conversation history.
 */

const OMDAA = "https://omdaa.com/api/v1";
/**
 * Rows read for the thread. A live conversation is kept whole, so this is what
 * the model sees of it: enough to follow a booking collected over several
 * messages without sending the whole thread to the provider.
 */
const HISTORY_LIMIT = 12;
/** Characters kept from each earlier message in the same conversation. */
const HISTORY_CHARS = 600;
/** Characters kept from the customer's new message. */
const MESSAGE_CHARS = 1_000;
/** One model's own time limit. A short answer usually lands in two or three seconds. */
const GEMINI_TIMEOUT_MS = 7_000;
/** How many models one reply may try, counting the merchant's own model first. */
const GEMINI_MAX_ATTEMPTS = 4;
/** Wait before repeating a model that already failed; a new model is tried at once. */
const GEMINI_BACKOFF_MS = [300, 300, 300];
// The worker keeps work that runs after the provider's answer alive for about
// thirty seconds, so every attempt shares one budget and the holding message
// still has time to leave. Each attempt is capped by what is left of it, so the
// chain always ends inside the budget however slow the models are.
const REPLY_BUDGET_MS = 27_000;
const SEND_TIMEOUT_MS = 20_000;
const MAX_REPLY_CHARS = 900;

/** Said when the model could not answer, so the customer is never left silent. */
const HOLDING_REPLY = "أهلاً بيك، صاحب النشاط هيتواصل معاك في أقرب وقت.";

type Deps = {
  db: any;
  /** The section that owns the conversation row, the limits and the handover. */
  tenantId: string;
  /** Every section the number serves; one merchant's sections answer together. */
  tenantIds?: string[];
  /** The conversation this message belongs to; a merchant's pause is keyed by it. */
  chatId?: string;
  sessionId: string;
  customer: string;
  /** Where the answer is addressed when the chat carries no phone number. */
  replyTo?: string;
  text: string;
  providerMessageId: string;
};

type SectionInfo = PromptSection;
type PackageInfo = PromptPackage;

export type ReplyOutcome = { replied: true } | { replied: false; reason: string };

function safeError(error: unknown): string {
  const message = error instanceof Error ? error.message : "unknown";
  return message
    .replace(/(?:AIza|Bearer\s+)[A-Za-z0-9_./-]{12,}/g, "[redacted]")
    .replace(/\s+/g, " ")
    .slice(0, 200);
}

/**
 * Turns package rows into what the prompt sees, each one carrying the section
 * it belongs to and the network that section runs on. A row is stamped from its
 * own tenant_id, so a package can never be labelled with another section's
 * network however similar its name or price is to a neighbour's.
 */
export function toPromptPackages(
  rows: Record<string, unknown>[],
  sectionNames: Map<string, string>,
  sectionNetworks: Map<string, string>,
): PackageInfo[] {
  return visiblePackages(
    rows.map((row) => {
      const tenantId = String(row["tenant_id"] ?? "");
      return {
        ...row,
        section: sectionNames.get(tenantId) ?? "",
        network: sectionNetworks.get(tenantId) ?? "",
      };
    }),
  );
}

/**
 * How long a message waits for an earlier one in the same conversation.
 *
 * Small on purpose: a customer should never feel the wait, so a second message
 * gives the first answer three seconds to be recorded and then goes ahead.
 */
export const CONVERSATION_WAIT_MS = 3_000;
export const CONVERSATION_POLL_MS = 300;

/**
 * Waits for the earlier message in this conversation to be answered.
 *
 * Two messages a second apart used to be answered in parallel: each answer was
 * written before the other existed, so both covered both questions. Here the
 * later one waits, briefly, for the earlier reply to be recorded, and its
 * answer then sees that reply instead of guessing at it.
 *
 * Returns true when nothing earlier is outstanding, or it settled in time;
 * false when the wait ran out and the answer had to go without it.
 */
export async function waitForEarlierReply(
  db: any,
  scope: string[],
  customer: string,
  providerMessageId: string,
  options: { waitMs?: number; pollMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
): Promise<boolean> {
  const waitMs = options.waitMs ?? CONVERSATION_WAIT_MS;
  const pollMs = options.pollMs ?? CONVERSATION_POLL_MS;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? (() => Date.now());
  const deadline = now() + waitMs;
  for (;;) {
    const pending = await db
      .from("whatsapp_incoming_messages")
      .select("id", { count: "exact", head: true })
      .in("tenant_id", scope)
      .eq("from_number", customer)
      .in("status", ["received", "processing"])
      .neq("provider_message_id", providerMessageId);
    // An unreadable count must not stall a customer: answer and move on.
    if (pending.error) return true;
    if (Number(pending.count ?? 0) === 0) return true;
    if (now() >= deadline) return false;
    await sleep(pollMs);
  }
}

/** A message older than this with no answer recorded is treated as abandoned. */
export const ABANDONED_AFTER_MS = 2 * 60 * 1000;

/**
 * Marks messages in this conversation that were recorded but never answered.
 *
 * A delivery can die after its row is written - the worker is recycled, the
 * background work is dropped - and then nothing ever answers it and nothing
 * says so. The next message in the same conversation answers it in substance,
 * because the history carries it, so this only makes the record honest and
 * leaves a line in the log.
 */
export async function reapAbandonedRows(
  db: any,
  scope: string[],
  customer: string,
  providerMessageId: string,
  now: Date = new Date(),
): Promise<number> {
  const cutoff = new Date(now.getTime() - ABANDONED_AFTER_MS).toISOString();
  const stale = await db
    .from("whatsapp_incoming_messages")
    .select("id")
    .in("tenant_id", scope)
    .eq("from_number", customer)
    .in("status", ["received", "processing"])
    .lt("created_at", cutoff)
    .neq("provider_message_id", providerMessageId)
    .limit(20);
  if (stale.error) return 0;
  const ids = ((stale.data ?? []) as { id: string }[]).map((row) => row.id);
  if (!ids.length) return 0;
  const marked = await db
    .from("whatsapp_incoming_messages")
    .update({ status: "abandoned", error: "no_reply_recorded" })
    .in("id", ids);
  if (marked.error) return 0;
  console.error("[WhatsApp AI] abandoned messages reaped", ids.length);
  return ids.length;
}

/**
 * The packages a customer may be quoted for these sections.
 *
 * This is the same table and the same two conditions the public price list
 * uses: `is_active` and `is_public`. A package the merchant hid from his link
 * (`is_public = false`) or retired (`is_active = false`) is never returned, so
 * the reply path cannot offer it. Nothing is cached: the query runs on every
 * message, so hiding a package takes effect on the next one.
 */
export async function loadSectionPackages(db: any, tenantIds: string[]) {
  return db
    .from("packages")
    .select("tenant_id,name,type,size_gb,minutes,price,is_active,is_public")
    .in("tenant_id", tenantIds)
    .eq("is_active", true)
    .eq("is_public", true)
    .order("price", { ascending: true });
}

/**
 * Reads the merchant's own Gemini key, model, business details and packages.
 * Every section the number serves contributes its details and its packages, so
 * one answer can cover a number shared between a merchant's own sections.
 */
async function loadMerchantConfig(db: any, tenantIds: string[], connectionId: string) {
  const assignment = await db
    .from("tenant_whatsapp_connection_assignments")
    .select("account_owner_id,connection_id,tenant_id")
    .in("tenant_id", tenantIds);
  if (assignment.error || !assignment.data?.length) return { error: "assignment_missing" as const };
  if (!(assignment.data as { connection_id: string }[]).some((row) => row.connection_id === connectionId)) {
    return { error: "assignment_mismatch" as const };
  }
  const ownerIds = [
    ...new Set((assignment.data as { account_owner_id: string | null }[]).map((row) => String(row.account_owner_id ?? "")).filter(Boolean)),
  ];
  if (ownerIds.length !== 1) return { error: "assignment_owner_ambiguous" as const };
  const ownerId = ownerIds[0];

  const [settings, tenants, key, preference, packages] = await Promise.all([
    db.from("tenant_settings").select("tenant_id,business_name,payment_numbers,business_phone").in("tenant_id", tenantIds),
    db.from("tenants").select("id,name,slug").in("id", tenantIds),
    db.from("account_assistant_settings").select("encrypted_api_key").eq("owner_id", ownerId).maybeSingle(),
    db.from("tenant_assistant_preferences").select("model").eq("owner_id", ownerId).eq("tenant_id", tenantIds[0]).maybeSingle(),
    // The same packages the merchant publishes on the public price list: the
    // ones a customer is allowed to be quoted.
    loadSectionPackages(db, tenantIds),
  ]);
  if (settings.error || key.error || preference.error) return { error: "config_unreadable" as const };
  if (packages.error) console.error("[WhatsApp AI] package list unreadable");

  const encryption = process.env["ASSISTANT_KEY_ENCRYPTION_SECRET"];
  if (!key.data?.encrypted_api_key || !encryption) return { error: "gemini_key_missing" as const };
  let apiKey: string;
  try {
    apiKey = await decryptApiKey(key.data.encrypted_api_key, encryption);
  } catch {
    return { error: "gemini_key_unreadable" as const };
  }
  // Every section on the number gets a name, from its own settings when it has
  // them and from the section record otherwise. Without this a section with no
  // settings row lost its label and its packages looked like everyone's.
  const settingsRows = (settings.data ?? []) as Record<string, unknown>[];
  const sectionNames = new Map<string, string>();
  // The network comes from the section's own slug, the same rule the public
  // price list uses: a WE section is created with a "we-" slug and every other
  // section runs on Etisalat. The name the merchant typed is only a label.
  const sectionNetworks = new Map<string, string>();
  for (const row of (tenants.data ?? []) as Record<string, unknown>[]) {
    const id = String(row.id ?? "");
    sectionNames.set(id, String(row.name ?? ""));
    sectionNetworks.set(id, isWeTenantSlug(String(row.slug ?? "")) ? "وي" : "اتصالات");
  }
  for (const row of settingsRows) {
    const id = String(row.tenant_id ?? "");
    const name = String(row.business_name ?? "").trim();
    if (name) sectionNames.set(id, name);
  }
  const sections: SectionInfo[] = tenantIds.map((tenantId) => {
    const row = settingsRows.find((item) => String(item.tenant_id ?? "") === tenantId);
    return {
      name: sectionNames.get(tenantId) ?? "",
      phone: String(row?.business_phone ?? ""),
      payments: String(row?.payment_numbers ?? ""),
      network: sectionNetworks.get(tenantId) ?? "",
    };
  });
  // The query already asks for active and public rows only; the same rule runs
  // again here so a package can never reach the prompt on a query mistake.
  const list: PackageInfo[] = toPromptPackages(
    (packages.data ?? []) as Record<string, unknown>[],
    sectionNames,
    sectionNetworks,
  );

  return {
    apiKey,
    model: typeof preference.data?.model === "string" && preference.data.model ? preference.data.model : "gemini-3.1-flash-lite",
    sections,
    packages: list,
  };
}

/**
 * The last few messages as the model sees them.
 *
 * The bot's own holding line is left out of the history. It carries no fact
 * about the merchant, and a history full of apologies is how the model learns
 * to answer a real question with one: a customer asking what the packages are
 * got the apology back because the four replies before it were the same line.
 */
/**
 * Statuses the bot decided never to answer: the merchant was handling the
 * conversation, the message was given up on, or a breaker stopped it. They are
 * left out of the thread entirely - kept in it, they read as questions still
 * waiting for an answer, and the next reply would answer a backlog the
 * merchant had already dealt with himself.
 */
const UNANSWERED_STATUSES = new Set(["paused", "abandoned", "skipped"]);

export function historyTurns(rows: Array<{ body?: string; reply_body?: string; status?: string }>) {
  return rows
    .filter((row) => !UNANSWERED_STATUSES.has(String(row.status ?? "")))
    .reverse()
    .flatMap((row) => [
      { role: "user", parts: [{ text: String(row.body ?? "").slice(0, HISTORY_CHARS) }] },
      ...(row.reply_body && String(row.reply_body).trim() !== HOLDING_REPLY
        ? [{ role: "model", parts: [{ text: String(row.reply_body).slice(0, HISTORY_CHARS) }] }]
        : []),
    ]);
}

async function claimRow(db: any, tenantId: string, providerMessageId: string): Promise<boolean> {
  const claimed = await db
    .from("whatsapp_incoming_messages")
    .update({ status: "processing", error: null })
    .eq("tenant_id", tenantId)
    .eq("provider_message_id", providerMessageId)
    .eq("status", "received")
    .select("id")
    .maybeSingle();
  return Boolean(claimed.data?.id);
}

async function finishRow(
  db: any,
  tenantId: string,
  providerMessageId: string,
  values: Record<string, unknown>,
) {
  const { error } = await db
    .from("whatsapp_incoming_messages")
    .update({ ...values, processed_at: new Date().toISOString() })
    .eq("tenant_id", tenantId)
    .eq("provider_message_id", providerMessageId);
  if (error) console.error("[WhatsApp AI] completion record failed");
}

/**
 * The reply text goes into the row before the send, not after it.
 *
 * Omdaa reports a send back as a from-me message on the same session, and the
 * webhook recognises its own answer by comparing that echo with the replies in
 * this table. Written after the send, the row was still empty while the echo
 * arrived: the bot read its own answer as the merchant taking the conversation
 * over and paused it for a quarter of an hour. On 25 December that is exactly
 * what happened on the second answer of a live conversation - the handover row
 * was written at 19:37:02.569 and the reply was recorded at 19:37:02.703, one
 * hundred and thirty milliseconds too late.
 *
 * Best effort: a failed write leaves the old behaviour rather than failing the
 * answer.
 */
async function recordPendingReply(
  db: any,
  tenantId: string,
  providerMessageId: string,
  reply: string,
) {
  const { error } = await db
    .from("whatsapp_incoming_messages")
    .update({ reply_body: reply })
    .eq("tenant_id", tenantId)
    .eq("provider_message_id", providerMessageId);
  if (error) console.error("[WhatsApp AI] pending reply record failed");
}

export async function answerInboundMessage(deps: Deps): Promise<ReplyOutcome> {
  const { db, tenantId, sessionId, customer, text, providerMessageId } = deps;
  // One address for everything that leaves the bot: the chat id when the
  // message had no phone in it, the number otherwise.
  const replyTarget = String(deps.replyTo ?? "").trim() || customer;
  // The number decides the section: one answer covers every section it serves.
  const scope = deps.tenantIds?.length ? deps.tenantIds : [tenantId];

  if (!(await claimRow(db, tenantId, providerMessageId))) {
    // Another delivery of the same message is already answering it.
    return { replied: false, reason: "already_claimed" };
  }

  // A number serving several of the merchant's sections is allowed when any of
  // them is paid, so a shared number never goes silent over which section the
  // conversation row happens to sit under.
  let premiumAllowed = false;
  for (const sectionId of scope) {
    const premium = await getTenantPremiumAccess(db, sectionId);
    if (premium.allowed) {
      premiumAllowed = true;
      break;
    }
  }
  if (!premiumAllowed) {
    await finishRow(db, tenantId, providerMessageId, { status: "failed", error: "subscription_not_allowed" });
    return { replied: false, reason: "subscription_not_allowed" };
  }

  const connection = await db
    .from("account_whatsapp_connections")
    .select("id")
    .eq("omdaa_session_id", sessionId)
    .maybeSingle();
  if (connection.error || !connection.data) {
    await finishRow(db, tenantId, providerMessageId, { status: "failed", error: "session_unknown" });
    return { replied: false, reason: "session_unknown" };
  }

  // A merchant writing to this customer pauses the bot for that customer only.
  // The pause is looked up by the conversation, the same key the merchant's own
  // message writes it under.
  const handover = await db
    .from("whatsapp_ai_handovers")
    .select("paused_until")
    .in("tenant_id", scope)
    .eq("chat_id", deps.chatId ?? "")
    .order("paused_until", { ascending: false })
    .limit(1);
  if (handover.error) {
    await finishRow(db, tenantId, providerMessageId, { status: "failed", error: "handover_unreadable" });
    return { replied: false, reason: "handover_unreadable" };
  }
  const pausedUntil = (handover.data ?? [])[0]?.paused_until as string | undefined;
  if (handoverActive(pausedUntil)) {
    await finishRow(db, tenantId, providerMessageId, { status: "paused", error: "merchant_handling" });
    return { replied: false, reason: "handover" };
  }

  // Runaway-loop breakers, not a quota: the platform row decides the numbers,
  // so they can be raised without a deploy, and they sit far above any real
  // conversation. Only a bot answering itself can reach them.
  const limitsRow = await db
    .from("whatsapp_ai_limits")
    .select("daily_reply_limit,customer_burst_limit,customer_burst_window_minutes,reply_models,network_prefixes")
    .eq("id", true)
    .maybeSingle();
  const limits = readLimits(limitsRow.data);

  const counted = await db
    .from("whatsapp_incoming_messages")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    // Counted as an attempt, not as a success: a loop whose sends are refused
    // would otherwise leave every counter at zero while the model is called
    // for every message that arrives.
    .in("status", ["replied", "failed"])
    .gte("created_at", startOfBusinessDay().toISOString());
  if (counted.error) {
    await finishRow(db, tenantId, providerMessageId, { status: "failed", error: "limit_unreadable" });
    return { replied: false, reason: "limit_unreadable" };
  }
  if (dailyLimitReached(Number(counted.count ?? 0), limits)) {
    await finishRow(db, tenantId, providerMessageId, { status: "skipped", error: "daily_loop_breaker" });
    console.error("[WhatsApp AI] daily loop breaker tripped");
    return { replied: false, reason: "daily_loop_breaker" };
  }

  const burst = await db
    .from("whatsapp_incoming_messages")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("from_number", customer)
    .in("status", ["replied", "failed"])
    .gte("created_at", burstWindowStart(limits).toISOString());
  if (burst.error) {
    await finishRow(db, tenantId, providerMessageId, { status: "failed", error: "limit_unreadable" });
    return { replied: false, reason: "limit_unreadable" };
  }
  if (customerBurstReached(Number(burst.count ?? 0), limits)) {
    await finishRow(db, tenantId, providerMessageId, { status: "skipped", error: "customer_loop_breaker" });
    console.error("[WhatsApp AI] customer loop breaker tripped");
    return { replied: false, reason: "customer_loop_breaker" };
  }

  // What the customer sees while the bot works. Read on its own so a missing
  // column never breaks the reply path, and fired before the model call so the
  // wait is visible from the first second.
  const presenceRow = await db
    .from("whatsapp_ai_limits")
    .select("send_typing")
    .eq("id", true)
    .maybeSingle();
  const presence = readPresenceSettings(presenceRow.error ? null : presenceRow.data);
  let presenceFailureLogged = false;
  const notePresenceFailure = (detail: string) => {
    if (presenceFailureLogged) return;
    presenceFailureLogged = true;
    console.error("[WhatsApp AI] typing indicator failed", detail);
  };

  const config = await loadMerchantConfig(db, scope, connection.data.id);
  if ("error" in config) {
    await finishRow(db, tenantId, providerMessageId, { status: "failed", error: config.error });
    return { replied: false, reason: config.error };
  }

  // Anything recorded in this conversation and never answered is marked here,
  // so a dropped delivery leaves a trace instead of a silent gap.
  await reapAbandonedRows(db, scope, customer, providerMessageId);

  // One message per conversation at a time: this one waits, briefly, for the
  // earlier answer so its reply can see it instead of merging both questions.
  const earlierSettled = await waitForEarlierReply(db, scope, customer, providerMessageId);
  if (!earlierSettled) console.info("[WhatsApp AI] answered without the earlier reply");

  const history = await db
    .from("whatsapp_incoming_messages")
    .select("body,reply_body,status")
    .in("tenant_id", scope)
    .eq("from_number", customer)
    .neq("provider_message_id", providerMessageId)
    .order("created_at", { ascending: false })
    .limit(HISTORY_LIMIT);
  if (history.error) {
    await finishRow(db, tenantId, providerMessageId, { status: "failed", error: "history_unreadable" });
    return { replied: false, reason: "history_unreadable" };
  }

  // Only this one conversation, and only a short tail of it: enough for the
  // model to follow the thread, small enough to keep every call cheap.
  const conversation = historyTurns((history.data ?? []) as { body?: string; reply_body?: string }[]);

  const omdaaKey = process.env["OMDAA_API_KEY"];
  if (!omdaaKey) {
    await finishRow(db, tenantId, providerMessageId, { status: "failed", error: "omdaa_key_missing" });
    return { replied: false, reason: "omdaa_key_missing" };
  }

  // The chain lives in settings so a dead model name is a data change, not a
  // deploy. An empty or missing chain falls back to the app's own model.
  const chain = Array.isArray(limitsRow.data?.reply_models)
    ? (limitsRow.data.reply_models as unknown[]).map((item) => String(item ?? "").trim()).filter(Boolean)
    : [];
  // A number from another network is the one case the bot must not quietly
  // accept: the words it needs are built here, not left to the model.
  const prefixes = readNetworkPrefixes(limitsRow.data);
  const sectionNetworks = config.sections.map((section) => section.network ?? "").filter(Boolean);
  const offeredNetworks = [...new Set(config.packages.map((item) => item.network ?? "").filter(Boolean))];
  const note = buildPrefixNote({
    check: checkNumberAgainstSections(text, sectionNetworks, prefixes),
    prefixes,
    offeredNetworks,
  });

  // Both calls are best effort and capped at two seconds each: a slow indicator
  // can never delay or change the answer.
  // One indicator at the start, one more only if the answer is taking longer
  // than eight seconds, and never a loop: the timer is cleared the moment the
  // reply comes back.
  // The Bearer token here is Omdaa's, the same one the reply itself goes out
  // with. config.apiKey is the merchant's model key, and Omdaa answers it with
  // 401 "Invalid token": that is how the first deploy lost the indicator while
  // every reply still arrived.
  const typingDeps = { apiKey: omdaaKey, sessionId, customer: replyTarget, onFailure: notePresenceFailure };
  let typingRefresh: ReturnType<typeof setTimeout> | null = null;
  if (presence.typing) {
    await showTyping(typingDeps);
    typingRefresh = setTimeout(() => {
      void showTyping(typingDeps);
    }, TYPING_REFRESH_MS);
  }

  let generated: Awaited<ReturnType<typeof generateReply>>;
  try {
    generated = await generateReply(
      { ...config, chain, note },
      conversation,
      text.slice(0, MESSAGE_CHARS),
    );
  } finally {
    if (typingRefresh) clearTimeout(typingRefresh);
  }
  if (!generated.ok) {
    // The provider's own words, every time: "ai_failed" alone names nothing.
    console.error("[WhatsApp AI] ai call failed", generated.detail);
    // A customer waiting in silence is the worst outcome we can produce, so a
    // short holding line goes out even when the model never answered. Its text
    // is recorded first for the same reason as a real reply: the echo of this
    // send must never read as the merchant taking over.
    await recordPendingReply(db, tenantId, providerMessageId, HOLDING_REPLY);
    const held = await sendText(omdaaKey, sessionId, replyTarget, HOLDING_REPLY);
    await finishRow(db, tenantId, providerMessageId, {
      status: "failed",
      error: generated.detail,
      reply_body: held.ok ? HOLDING_REPLY : null,
    });
    return { replied: false, reason: "ai_failed" };
  }

  const reply = generated.reply.slice(0, MAX_REPLY_CHARS);
  await recordPendingReply(db, tenantId, providerMessageId, reply);
  const sent = await sendText(omdaaKey, sessionId, replyTarget, reply);
  if (!sent.ok) {
    // Nothing reached the customer, so the row keeps no reply text: history
    // must never show the model an answer that was never delivered.
    await finishRow(db, tenantId, providerMessageId, { status: "failed", error: sent.error, reply_body: null });
    return { replied: false, reason: sent.error === "send_uncertain" ? "send_uncertain" : "send_rejected" };
  }

  await finishRow(db, tenantId, providerMessageId, { status: "replied", reply_body: reply, error: null });
  return { replied: true };
}

/** One text message through the merchant's own Omdaa session. */
async function sendText(
  apiKey: string,
  sessionId: string,
  customer: string,
  message: string,
): Promise<{ ok: boolean; error: string }> {
  let response: Response;
  try {
    response = await fetch(`${OMDAA}/messages/send-text`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ sessionId, to: customer, message }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch (error) {
    // The provider may or may not have accepted it; never resend automatically.
    console.error("[WhatsApp AI] send outcome uncertain", safeError(error));
    return { ok: false, error: "send_uncertain" };
  }
  // The provider's own answer, kept whole: a rejected send used to leave the
  // status behind in the database and nothing in the log, which is no way to
  // find out why a customer never received an answer.
  const raw = await response.text().catch(() => "");
  let body: { success?: boolean } | null = null;
  try {
    body = raw ? (JSON.parse(raw) as { success?: boolean }) : null;
  } catch {
    body = null;
  }
  if (!response.ok || body?.success === false) {
    console.error(
      "[WhatsApp AI] send rejected",
      response.status,
      raw.replace(/\s+/g, " ").trim().slice(0, 200),
    );
    return { ok: false, error: `send_rejected_${response.status}` };
  }
  return { ok: true, error: "" };
}

/**
 * Asks for one short reply, walking the model chain in order until a model
 * answers or the shared budget runs out. Attempts that would start with less
 * than three seconds left are skipped, so the holding message still goes out.
 */
export async function generateReply(
  config: { apiKey: string; model: string; chain?: string[]; note?: string; sections: SectionInfo[]; packages: PackageInfo[] },
  conversation: Array<{ role: string; parts: { text: string }[] }>,
  text: string,
): Promise<{ ok: true; reply: string } | { ok: false; detail: string }> {
  const started = Date.now();
  let detail = "gemini_failed";
  // The chain from settings is the order, tried one model per attempt until one
  // answers or the budget runs out. A dead name or a busy model costs one
  // attempt, not the customer's answer. With no chain stored, the merchant's own
  // model is tried again rather than leaving the customer unanswered.
  const configured = (config.chain ?? []).map((item) => item.trim()).filter(Boolean);
  const plan = configured.length
    ? configured.slice(0, GEMINI_MAX_ATTEMPTS)
    : Array.from({ length: GEMINI_MAX_ATTEMPTS }, () => config.model);
  let previous = "";
  for (let attempt = 0; attempt < plan.length; attempt += 1) {
    const model = plan[attempt] ?? config.model;
    if (attempt > 0 && model === previous) {
      const wait = GEMINI_BACKOFF_MS[attempt - 1];
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    }
    previous = model;
    const left = REPLY_BUDGET_MS - (Date.now() - started);
    const budget = Math.min(GEMINI_TIMEOUT_MS, left);
    if (budget < 3_000) break;
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": config.apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: buildSystemPrompt({ ...config, renewal: renewalLine(), note: config.note }) }] },
            contents: [...conversation, { role: "user", parts: [{ text }] }],
            generationConfig: { temperature: 0.35, maxOutputTokens: 350 },
          }),
          signal: AbortSignal.timeout(budget),
        },
      );
      if (!response.ok) {
        // The provider's own message distinguishes "overloaded" from "model
        // not available"; the bare status code never could.
        const body = await response.text().catch(() => "");
        const reason = body.replace(/\s+/g, " ").trim().slice(0, 200);
        detail = `gemini_status_${response.status}${reason ? `: ${reason}` : ""}`;
      } else {
        const body = (await response.json()) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[];
        };
        const reply = (body.candidates?.[0]?.content?.parts ?? [])
          .map((part) => part.text ?? "")
          .join("")
          .trim();
        if (reply) {
          // Which model answered, and how long it took. Without this a chain
          // that quietly fell back reads exactly like one that did not.
          console.log("[WhatsApp AI] answered", model, `${Date.now() - started}ms`, `attempt ${attempt + 1}`);
          return { ok: true, reply };
        }
        detail = "gemini_empty_reply";
      }
    } catch (error) {
      detail = safeError(error);
    }
    // Every failed attempt names itself, whatever went wrong. An HTTP error
    // used to skip this line, which hid a dead model name completely.
    console.error("[WhatsApp AI] attempt failed", model, detail);
  }
  return { ok: false, detail };
}
