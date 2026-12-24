/**
 * Platform (owner) WhatsApp sender.
 *
 * This is the platform's own Omdaa session, kept separate from every tenant's
 * session in `account_whatsapp_connections`. It only sends the platform's own
 * notifications: merchant-facing messages go to the merchant's number, and
 * owner-facing messages go to the owner alert number configured in settings.
 *
 * Every attempt is recorded in `platform_whatsapp_sends` so a failed send is
 * visible instead of silent. Nothing here throws at a caller: a WhatsApp
 * problem must never break the in-app notification or the Push delivery it
 * mirrors.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { normalizeEgyptPhone } from "./rules";
import {
  GREETING_VARIABLE,
  MERCHANT_NAME_VARIABLE,
  PLATFORM_WHATSAPP_TEMPLATES,
  firstName,
  tidyMessage,
  cairoGreeting,
  platformWhatsAppTemplate,
  renderTemplate,
  templateVariables,
  validateTemplateBody,
  type PlatformWhatsAppTemplateKey,
} from "./whatsapp-notify-templates";

const OMDAA = "https://omdaa.com/api/v1";

type Db = { from: (table: string) => any; rpc?: (name: string, args?: Record<string, unknown>) => Promise<any> };

export type PlatformWhatsAppSettings = {
  id: boolean;
  omdaa_session_id: string | null;
  connection_status: string | null;
  connected_phone: string | null;
  connected_name: string | null;
  owner_alert_phone: string | null;
  enabled_types: Record<string, boolean> | null;
  updated_at: string | null;
};

export type PlatformWhatsAppSendLogRow = {
  id: string;
  created_at: string;
  template_key: string;
  audience: string;
  tenant_id: string | null;
  recipient_phone: string | null;
  status: "sent" | "failed" | "skipped";
  error: string | null;
  provider_ref: string | null;
};

function db(): Db {
  return supabaseAdmin as unknown as Db;
}

function omdaaKey(): string {
  const key = process.env["OMDAA_API_KEY"];
  if (!key) throw new Error("خدمة واتساب غير متاحة حاليًا من خلال نت لايت. تواصل مع الدعم.");
  return key;
}

function providerError(status: number, body: unknown): string {
  const message = body && typeof body === "object" && "message" in body
    ? String((body as { message: unknown }).message)
    : "";
  if (status === 401 || status === 403) return "تعذر إكمال طلب واتساب من خلال نت لايت. حاول مرة أخرى أو تواصل مع الدعم.";
  if (status === 404) return "تعذر العثور على جلسة واتساب المنصة. أعد ربط واتساب من إعدادات المنصة.";
  return message || "تعذر إرسال الرسالة من خلال نت لايت. حاول مرة أخرى أو تواصل مع الدعم.";
}

async function omdaaJson(path: string, init: RequestInit = {}): Promise<any> {
  const key = omdaaKey();
  const res = await fetch(`${OMDAA}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || body?.success === false) {
    const error = new Error(providerError(res.status, body)) as Error & { status?: number; providerMessage?: string };
    error.status = res.status;
    error.providerMessage = String(body?.message ?? "");
    throw error;
  }
  return body;
}

export async function readPlatformWhatsAppSettings(store: Db = db()): Promise<PlatformWhatsAppSettings | null> {
  const { data, error } = await store.from("platform_whatsapp_settings").select("*").eq("id", true).maybeSingle();
  if (error) throw new Error("تعذر قراءة إعدادات واتساب المنصة: " + error.message);
  return (data as PlatformWhatsAppSettings | null) ?? null;
}

export async function savePlatformWhatsAppSettings(patch: Record<string, unknown>, userId?: string) {
  const payload: Record<string, unknown> = {
    id: true,
    ...patch,
    updated_at: new Date().toISOString(),
  };
  if (userId) payload["updated_by"] = userId;
  const { error } = await db().from("platform_whatsapp_settings").upsert(payload, { onConflict: "id" });
  if (error) throw new Error("تعذر حفظ إعدادات واتساب المنصة: " + error.message);
}

/** The merchant's own WhatsApp number, carried from the join request into the tenant. */
export async function resolveMerchantPhone(tenantId: string, store: Db = db()): Promise<string> {
  const { data: tenant, error } = await store.from("tenants").select("contact_phone").eq("id", tenantId).maybeSingle();
  if (error) throw new Error("تعذر قراءة رقم واتساب النشاط: " + error.message);
  const saved = typeof tenant?.contact_phone === "string" ? tenant.contact_phone.trim() : "";
  if (saved) return saved;
  // Tenants created before the phone was carried over still have it on their
  // application; the onboarding ledger is the reliable link between the two.
  const { data: ledger } = await store.from("tenant_application_onboarding")
    .select("application_id").eq("tenant_id", tenantId).maybeSingle();
  if (ledger?.application_id) {
    const { data: application } = await store.from("tenant_applications")
      .select("phone").eq("id", ledger.application_id).maybeSingle();
    const fromApplication = typeof application?.phone === "string" ? application.phone.trim() : "";
    if (fromApplication) return fromApplication;
  }
  // A merchant who connected a WhatsApp number without filling a contact number
  // is still reachable on the number he connected: a notification about his own
  // account must not be dropped because one field is empty. When a merchant has
  // more than one connection, the most recently updated one is used.
  const { data: assignments, error: assignmentError } = await store
    .from("tenant_whatsapp_connection_assignments")
    .select("connection_id,updated_at")
    .eq("tenant_id", tenantId)
    .order("updated_at", { ascending: false });
  if (assignmentError) {
    console.warn("[Platform WhatsApp] could not read the tenant connections", assignmentError.message);
    return "";
  }
  const connectionIds = (assignments ?? [])
    .map((row: { connection_id?: string | null }) => String(row.connection_id ?? ""))
    .filter(Boolean);
  if (!connectionIds.length) return "";
  const { data: connections, error: connectionError } = await store
    .from("account_whatsapp_connections")
    .select("id,connected_phone,updated_at")
    .in("id", connectionIds)
    .order("updated_at", { ascending: false });
  if (connectionError) {
    console.warn("[Platform WhatsApp] could not read the connected numbers", connectionError.message);
    return "";
  }
  for (const connection of connections ?? []) {
    const phone = typeof connection.connected_phone === "string" ? connection.connected_phone.trim() : "";
    if (phone) return phone;
  }
  return "";
}

async function logSend(row: {
  templateKey: string;
  audience: string;
  tenantId: string | null;
  recipientPhone: string;
  status: "sent" | "failed" | "skipped";
  error: string;
  providerRef?: string;
  announcementId?: string | null;
}) {
  try {
    const { error } = await db().from("platform_whatsapp_sends").insert({
      template_key: row.templateKey,
      audience: row.audience,
      tenant_id: row.tenantId,
      recipient_phone: row.recipientPhone || null,
      status: row.status,
      error: row.error ? row.error.slice(0, 500) : null,
      provider_ref: row.providerRef || null,
      announcement_id: row.announcementId || null,
    });
    if (error) console.error("[Platform WhatsApp] could not record send", error.message);
  } catch (error) {
    console.error("[Platform WhatsApp] could not record send", error);
  }
}

export type PlatformWhatsAppDispatch = {
  templateKey: PlatformWhatsAppTemplateKey;
  tenantId?: string | null;
  /** Explicit recipient, used before a tenant exists (join request) or for a test send. */
  recipientPhone?: string | null;
  variables?: Record<string, string>;
  /** Set for bulk announcements so the owner screen can show per-campaign progress. */
  announcementId?: string | null;
  /** Test sends bypass the per-type switch and never touch business data. */
  force?: boolean;
};

/**
 * Sends one template to the right recipient and records the outcome.
 * Returns what happened; never throws.
 */
export async function dispatchPlatformWhatsApp(input: PlatformWhatsAppDispatch): Promise<{
  status: "sent" | "failed" | "skipped";
  error: string;
}> {
  const store = db();
  let recipient = "";
  let audience = "merchant";
  let templateKey = String(input.templateKey);
  try {
    const definition = platformWhatsAppTemplate(input.templateKey);
    audience = definition.audience;
    const settings = await readPlatformWhatsAppSettings(store);

    if (!input.force && settings?.enabled_types && settings.enabled_types[definition.key] === false) {
      await logSend({ announcementId: input.announcementId ?? null, templateKey, audience, tenantId: input.tenantId ?? null, recipientPhone: "", status: "skipped", error: "النوع موقوف من إعدادات المنصة" });
      return { status: "skipped", error: "النوع موقوف من إعدادات المنصة" };
    }

    if (input.recipientPhone) recipient = normalizeEgyptPhone(input.recipientPhone);
    if (!recipient && definition.audience === "owner") recipient = normalizeEgyptPhone(settings?.owner_alert_phone ?? "");
    if (!recipient && definition.audience === "merchant" && input.tenantId) {
      recipient = normalizeEgyptPhone(await resolveMerchantPhone(input.tenantId, store));
    }

    if (recipient.length < 10) {
      const error = definition.audience === "owner"
        ? "لا يوجد رقم لتنبيهات المالك في إعدادات واتساب"
        : "لا يوجد رقم واتساب مسجل للنشاط";
      await logSend({ announcementId: input.announcementId ?? null, templateKey, audience, tenantId: input.tenantId ?? null, recipientPhone: recipient, status: "skipped", error });
      return { status: "skipped", error };
    }

    if (!settings?.omdaa_session_id || settings.connection_status !== "connected") {
      const error = "جلسة واتساب المنصة غير متصلة";
      await logSend({ announcementId: input.announcementId ?? null, templateKey, audience, tenantId: input.tenantId ?? null, recipientPhone: recipient, status: "skipped", error });
      return { status: "skipped", error };
    }

    const { data: savedTemplate, error: templateError } = await store.from("platform_whatsapp_templates")
      .select("body").eq("template_key", definition.key).maybeSingle();
    if (templateError) throw new Error("تعذر قراءة قالب الرسالة: " + templateError.message);
    const body = typeof savedTemplate?.body === "string" && savedTemplate.body.trim()
      ? savedTemplate.body
      : definition.defaultBody;

    const variables: Record<string, string> = {
      ...(input.variables ?? {}),
      [GREETING_VARIABLE]: cairoGreeting(new Date()),
    };
    // The opening line names the merchant by first name. It comes from the
    // caller when it already has the application, otherwise from the tenant.
    if (!variables[MERCHANT_NAME_VARIABLE] && input.tenantId) {
      try {
        const { data: tenantName } = await store.from("tenants").select("name").eq("id", input.tenantId).maybeSingle();
        variables[MERCHANT_NAME_VARIABLE] = firstName(tenantName?.name);
      } catch (error) {
        console.warn("[Platform WhatsApp] could not read the merchant name", error);
      }
    }
    variables[MERCHANT_NAME_VARIABLE] = firstName(variables[MERCHANT_NAME_VARIABLE]);
    // A line that only carries a value we do not have (for example a rejection
    // reason that was never written) is dropped instead of sent half-empty.
    // The opening line is kept even without a name and cleaned instead.
    const openingVariables = new Set([GREETING_VARIABLE, MERCHANT_NAME_VARIABLE]);
    const usableBody = body
      .split("\n")
      .filter((line: string) => templateVariables(line).every((name) => openingVariables.has(name) || (variables[name] ?? "").trim() !== ""))
      .join("\n");
    const text = tidyMessage(renderTemplate(usableBody, variables), {
      dropHonorific: !variables[MERCHANT_NAME_VARIABLE],
      greeting: variables[GREETING_VARIABLE] ?? "",
    });
    if (!text) throw new Error("نص الرسالة فارغ بعد التجهيز");

    const result = await sendPlatformWhatsAppText(settings.omdaa_session_id, recipient, text);
    if (!result.ok) {
      await logSend({ announcementId: input.announcementId ?? null, templateKey, audience, tenantId: input.tenantId ?? null, recipientPhone: recipient, status: "failed", error: result.error });
      return { status: "failed", error: result.error };
    }
    await logSend({ announcementId: input.announcementId ?? null, templateKey, audience, tenantId: input.tenantId ?? null, recipientPhone: recipient, status: "sent", error: "", providerRef: result.providerRef });
    return { status: "sent", error: "" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "تعذر إرسال رسالة واتساب";
    console.warn("[Platform WhatsApp] dispatch failed", { templateKey, message });
    await logSend({ announcementId: input.announcementId ?? null, templateKey, audience, tenantId: input.tenantId ?? null, recipientPhone: recipient, status: "failed", error: message });
    return { status: "failed", error: message };
  }
}

/**
 * Which template mirrors a given in-app notification. Adding a new notification
 * type here is the only step needed for it to reach WhatsApp as well.
 */
export function templateKeyForNotification(
  category: string,
  audience: "merchant" | "owner",
): PlatformWhatsAppTemplateKey | null {
  // The merchant's "request received", "approved" and "rejected" messages are
  // sent explicitly at those moments, so the merchant_application notification
  // itself must not send a second one.
  if (category === "merchant_application") return audience === "owner" ? "join_request_owner" : null;
  if (audience === "merchant") {
    if (category === "invoice_created") return "invoice_issued";
    if (category === "problem_report_update") return "support_reply_merchant";
    if (category === "subscription_status") return "subscription_status";
    // The reminder picks its own template by how many days are left; this is the
    // one used if a caller ever sends the category without naming the day.
    if (category === "subscription_reminder") return "subscription_reminder_7d";
    if (category === "customer_activity") return "customer_activity";
    if (category === "line_activity") return "line_activity";
    if (category === "whatsapp_status") return "whatsapp_status";
    if (category === "scheduled_invoice_batch") return "scheduled_invoice_batch";
    if (category === "family_discount_expiry") return "family_discount_expiry";
    if (category === "platform_announcement") return "platform_announcement";
    return null;
  }
  if (category === "problem_report") return "support_ticket_owner";
  if (category === "subscription_request") return "subscription_request_owner";
  if (category === "capacity_request") return "capacity_request_owner";
  if (category === "payment_proof") return "payment_proof_owner";
  return null;
}

/**
 * Mirrors one already-created notification to WhatsApp. Called from the single
 * notification funnel, so a type wired into it needs no extra work here.
 */
export async function dispatchNotificationToPlatformWhatsApp(input: {
  category: string;
  audience: "merchant" | "owner";
  tenantId: string | null;
  variables?: Record<string, string>;
  announcementId?: string | null;
}): Promise<void> {
  const templateKey = templateKeyForNotification(input.category, input.audience);
  if (!templateKey) return;
  const variables: Record<string, string> = { ...(input.variables ?? {}) };
  if (input.tenantId && !variables["اسم_النشاط"]) {
    try {
      const { data } = await db().from("tenants").select("name").eq("id", input.tenantId).maybeSingle();
      if (data?.name) variables["اسم_النشاط"] = String(data.name);
    } catch (error) {
      console.warn("[Platform WhatsApp] could not read tenant name", error);
    }
  }
  await dispatchPlatformWhatsApp({ templateKey, tenantId: input.tenantId, variables, announcementId: input.announcementId ?? null });
}

export async function sendPlatformWhatsAppText(sessionId: string, to: string, message: string): Promise<{
  ok: boolean;
  error: string;
  providerRef: string;
}> {
  try {
    const res = await fetch(`${OMDAA}/messages/send-text`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${omdaaKey()}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ sessionId, to, message }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => null)) as { success?: boolean; message?: string; data?: Record<string, unknown> } | null;
    if (!res.ok || body?.success === false) {
      // The provider answers with a bare "Failed to send message" for numbers it
      // will not deliver to, so the status and the raw answer are kept in the
      // log: without them the ledger cannot say why a message was refused.
      console.warn("[Platform WhatsApp] provider rejected", {
        status: res.status,
        message: String(body?.message ?? "").slice(0, 200),
        to: `***${to.slice(-4)}`,
      });
      return { ok: false, error: providerError(res.status, body), providerRef: "" };
    }
    const payloadData = body?.data ?? {};
    const providerRef = String(payloadData["id"] ?? payloadData["messageId"] ?? payloadData["message_id"] ?? "");
    return { ok: true, error: "", providerRef };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      return { ok: false, error: "انتهت مهلة الوصول إلى خدمة واتساب", providerRef: "" };
    }
    return { ok: false, error: "تعذر الوصول إلى خدمة واتساب من خلال نت لايت", providerRef: "" };
  }
}

/* ------------------------------------------------------------------ */
/* Platform session (Omdaa)                                            */
/* ------------------------------------------------------------------ */

export async function createPlatformWhatsAppSession(): Promise<string> {
  const created = await omdaaJson("/sessions/create", {
    method: "POST",
    body: JSON.stringify({ deviceName: "Net Lite Platform", name: "Net Lite Platform" }),
  });
  const data = created?.data ?? created;
  const sessionId = data.sessionId ?? data.id ?? data.session?.id;
  if (typeof sessionId !== "string" || !sessionId) {
    throw new Error("تعذر إنشاء جلسة واتساب للمنصة. حاول مرة أخرى.");
  }
  await savePlatformWhatsAppSettings({
    omdaa_session_id: sessionId,
    connection_status: "qr_pending",
    connected_phone: null,
    connected_name: null,
  });
  return sessionId;
}

const QR_READY_RETRIES = 6;
const QR_READY_DELAYS_MS = [500, 750, 1_000, 1_500, 2_000, 2_500] as const;

function qrNotReady(error: unknown): boolean {
  const typed = error as { status?: number; providerMessage?: string };
  return typed?.status === 400 && /qr\s*code\s*not\s*generated\s*yet/i.test(typed?.providerMessage ?? "");
}

async function fetchQrImage(sessionId: string): Promise<string> {
  const key = omdaaKey();
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`${OMDAA}/sessions/${encodeURIComponent(sessionId)}/qr?format=image`, {
        headers: { Authorization: `Bearer ${key}`, Accept: "image/png, application/json" },
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        const error = new Error(providerError(res.status, body)) as Error & { status?: number; providerMessage?: string };
        error.status = res.status;
        error.providerMessage = String((body as { message?: unknown } | null)?.message ?? "");
        throw error;
      }
      const type = res.headers.get("content-type") || "";
      if (type.includes("image/")) {
        const bytes = new Uint8Array(await res.arrayBuffer());
        let binary = "";
        for (let index = 0; index < bytes.length; index += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
        }
        return `data:${type};base64,${btoa(binary)}`;
      }
      const body = (await res.json().catch(() => null)) as any;
      const qr = body?.data?.qr ?? body?.data?.qrCode ?? body?.qr ?? body?.qrCode;
      if (typeof qr === "string" && qr.startsWith("data:image/")) return qr;
      throw new Error("تعذر تجهيز رمز ربط واتساب. حاول تحديث الرمز.");
    } catch (error) {
      if (!qrNotReady(error) || attempt >= QR_READY_RETRIES) {
        if (qrNotReady(error)) {
          throw new Error("استغرق تجهيز رمز ربط واتساب وقتًا أطول من المعتاد. انتظر قليلًا ثم اضغط تحديث الرمز.");
        }
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, QR_READY_DELAYS_MS[attempt]));
    }
  }
}

/** Returns a fresh QR image for the platform session, creating the session when needed. */
export async function platformWhatsAppQr(): Promise<string> {
  omdaaKey();
  const settings = await readPlatformWhatsAppSettings();
  let sessionId = settings?.omdaa_session_id ?? "";
  if (!sessionId) {
    sessionId = await createPlatformWhatsAppSession();
  } else if (settings?.connection_status !== "connected") {
    try {
      await omdaaJson(`/sessions/${encodeURIComponent(sessionId)}/qr/regenerate`, { method: "POST", body: JSON.stringify({}) });
    } catch (error) {
      const typed = error as { status?: number };
      if (typed?.status !== 404) throw error;
      sessionId = await createPlatformWhatsAppSession();
    }
  }
  let qr: string;
  try {
    qr = await fetchQrImage(sessionId);
  } catch (error) {
    const typed = error as { status?: number };
    if (typed?.status !== 404) throw error;
    sessionId = await createPlatformWhatsAppSession();
    qr = await fetchQrImage(sessionId);
  }
  if (settings?.connection_status !== "connected") {
    await savePlatformWhatsAppSettings({ connection_status: "qr_pending" });
  }
  return qr;
}

export type PlatformWhatsAppStatus = {
  hasKey: boolean;
  hasSession: boolean;
  connected: boolean;
  state: string;
  phone: string;
  name: string;
  error: string;
};

/** Reads the live provider state and keeps the saved connection row in step with it. */
export async function refreshPlatformWhatsAppStatus(): Promise<PlatformWhatsAppStatus> {
  const settings = await readPlatformWhatsAppSettings();
  const base: PlatformWhatsAppStatus = {
    hasKey: !!process.env["OMDAA_API_KEY"],
    hasSession: !!settings?.omdaa_session_id,
    connected: false,
    state: settings?.connection_status ?? "not_created",
    phone: settings?.connected_phone ?? "",
    name: settings?.connected_name ?? "",
    error: "",
  };
  if (!base.hasKey) return { ...base, error: "خدمة واتساب غير متاحة حاليًا من خلال نت لايت. تواصل مع الدعم." };
  if (!settings?.omdaa_session_id) return { ...base, error: "لم يتم ربط رقم واتساب للمنصة بعد" };
  try {
    const body = await omdaaJson(`/sessions/${encodeURIComponent(settings.omdaa_session_id)}/status`, {
      signal: AbortSignal.timeout(8_000),
    });
    const data = body?.data ?? body ?? {};
    const connected = !!(data.connected ?? data.isConnected ?? data.status === "connected");
    const phone = String(data.user?.id ?? data.phoneNumber ?? settings.connected_phone ?? "").split(/[:@]/)[0] ?? "";
    const name = String(data.user?.name ?? settings.connected_name ?? "");
    await savePlatformWhatsAppSettings({
      connection_status: connected ? "connected" : "disconnected",
      connected_phone: phone || null,
      connected_name: name || null,
    });
    return {
      ...base,
      connected,
      state: String(data.status ?? (connected ? "connected" : "disconnected")),
      phone,
      name,
      error: connected ? "" : "امسح رمز QR لربط واتساب المنصة",
    };
  } catch (error) {
    return { ...base, error: error instanceof Error ? error.message : "تعذر فحص حالة جلسة واتساب" };
  }
}

export async function disconnectPlatformWhatsApp(): Promise<{ ok: true }> {
  const settings = await readPlatformWhatsAppSettings();
  if (!settings?.omdaa_session_id) {
    await savePlatformWhatsAppSettings({ connection_status: "disconnected" });
    return { ok: true };
  }
  try {
    await omdaaJson(`/sessions/${encodeURIComponent(settings.omdaa_session_id)}/logout`, {
      method: "DELETE",
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name !== "TimeoutError" && name !== "AbortError") throw error;
    throw new Error("انتهت مهلة فصل واتساب المنصة. حدّث الحالة وحاول مرة أخرى.");
  }
  await savePlatformWhatsAppSettings({
    connection_status: "disconnected",
    connected_phone: null,
    connected_name: null,
  });
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* Templates                                                           */
/* ------------------------------------------------------------------ */

export type PlatformWhatsAppTemplateView = {
  key: string;
  title: string;
  audience: string;
  description: string;
  variables: string[];
  defaultBody: string;
  body: string;
  customized: boolean;
  updatedAt: string | null;
};

export async function listPlatformWhatsAppTemplates(): Promise<PlatformWhatsAppTemplateView[]> {
  const { data, error } = await db().from("platform_whatsapp_templates")
    .select("template_key,body,updated_at");
  if (error) throw new Error("تعذر تحميل قوالب واتساب: " + error.message);
  const saved = new Map<string, { body: string; updated_at: string | null }>(
    (data ?? []).map((row: { template_key: string; body: string; updated_at: string | null }) => [row.template_key, row]),
  );
  // The owner page lists every merchant template first, then the owner ones.
  const ordered = [...PLATFORM_WHATSAPP_TEMPLATES].sort((left, right) => {
    const rank = (audience: string) => (audience === "merchant" ? 0 : 1);
    return rank(left.audience) - rank(right.audience);
  });
  return ordered.map((definition) => {
    const stored = saved.get(definition.key);
    const body = stored?.body?.trim() ? stored.body : definition.defaultBody;
    return {
      key: definition.key,
      title: definition.title,
      audience: definition.audience,
      description: definition.description,
      variables: [GREETING_VARIABLE, ...definition.variables],
      defaultBody: definition.defaultBody,
      body,
      customized: !!stored && stored.body.trim() !== definition.defaultBody.trim(),
      updatedAt: stored?.updated_at ?? null,
    };
  });
}

export async function savePlatformWhatsAppTemplate(key: PlatformWhatsAppTemplateKey, body: string, userId?: string) {
  const validation = validateTemplateBody(key, body);
  if (!validation.ok) throw new Error(validation.message);
  const definition = platformWhatsAppTemplate(key);
  const text = body.trim();
  if (text === definition.defaultBody.trim()) {
    await resetPlatformWhatsAppTemplate(key);
    return { ok: true as const, reset: true };
  }
  const { error } = await db().from("platform_whatsapp_templates").upsert({
    template_key: key,
    body: text,
    updated_at: new Date().toISOString(),
    ...(userId ? { updated_by: userId } : {}),
  }, { onConflict: "template_key" });
  if (error) throw new Error("تعذر حفظ القالب: " + error.message);
  return { ok: true as const, reset: false };
}

export async function resetPlatformWhatsAppTemplate(key: PlatformWhatsAppTemplateKey) {
  const { error } = await db().from("platform_whatsapp_templates").delete().eq("template_key", key);
  if (error) throw new Error("تعذر استعادة القالب الأصلي: " + error.message);
  return { ok: true as const };
}

export async function listPlatformWhatsAppSends(limit = 30): Promise<PlatformWhatsAppSendLogRow[]> {
  const { data, error } = await db().from("platform_whatsapp_sends")
    .select("id,created_at,template_key,audience,tenant_id,recipient_phone,status,error,provider_ref")
    .order("created_at", { ascending: false })
    .limit(Math.min(Math.max(limit, 1), 100));
  if (error) throw new Error("تعذر تحميل سجل رسائل واتساب: " + error.message);
  return (data ?? []) as PlatformWhatsAppSendLogRow[];
}

/** Variables used by a template, for the "allowed variables" line in the owner page. */
export function allowedTemplateVariables(key: PlatformWhatsAppTemplateKey): string[] {
  return [GREETING_VARIABLE, ...platformWhatsAppTemplate(key).variables];
}

export function templateVariableList(body: string): string[] {
  return templateVariables(body);
}
