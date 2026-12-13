import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { registerOmdaaWebhookV2, sanitizeOmdaaWebhookDiagnostic } from "@/lib/omdaa-webhook-v2.server";
import { getTenantPremiumAccess } from "@/lib/platform-trial.server";

const OMDAA = "https://omdaa.com/api/v1";

class OmdaaApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "OmdaaApiError";
  }
}

type Ctx = { supabase: { rpc: (fn: "is_tenant_admin" | "current_tenant_id") => PromiseLike<{ data: any; error?: any }>; from: (table: string) => any } };

async function assertOwner(context: Ctx) {
  const { data } = await context.supabase.rpc("is_tenant_admin");
  if (!data) throw new Error("غير مسموح");
}

async function assertPaidSubscription(context: Ctx) {
  const tenant = await context.supabase.rpc("current_tenant_id");
  if (tenant.error || !tenant.data) throw new Error("تعذر تحديد اشتراك النشاط");
  const access = await getTenantPremiumAccess(context.supabase, tenant.data);
  if (!access.allowed) throw new Error("انتهت التجربة المجانية. ربط واتساب والمزايا المتقدمة متاحة بالاشتراك المدفوع.");
  return tenant.data as string;
}

function providerError(status: number, body: unknown): string {
  const msg = body && typeof body === "object" && "message" in body ? String((body as { message: unknown }).message) : "";
  if (status === 401 || status === 403) return "مفتاح Omdaa غير صحيح أو لا يملك الصلاحيات المطلوبة";
  if (status === 404) return "جلسة واتساب غير موجودة في Omdaa";
  return `تعذر الاتصال بخدمة Omdaa (${status})${msg ? `: ${msg}` : ""}`;
}

async function omdaaJson(path: string, init: RequestInit = {}) {
  const key = process.env["OMDAA_API_KEY"];
  if (!key) throw new Error("مفتاح Omdaa غير مضبوط على الخادم");
  const res = await fetch(`${OMDAA}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers },
  });
  const body = await res.json().catch(() => null) as any;
  if (!res.ok || body?.success === false) throw new OmdaaApiError(res.status, providerError(res.status, body));
  return body;
}

type WebhookProbe = {
  ok: boolean;
  httpStatus: number | null;
  message: string;
  configured?: boolean;
  urlStatus?: "match" | "different" | "not_returned";
  hasSecret?: boolean;
  events?: string[];
  state?: string;
  circuitOpen?: boolean;
  sent?: number;
  delivered?: number;
  failed?: number;
  lastStatus?: number;
};

async function probeOmdaaWebhook(path: string): Promise<WebhookProbe> {
  const key = process.env["OMDAA_API_KEY"];
  if (!key) return { ok: false, httpStatus: null, message: "مفتاح Omdaa غير مضبوط على الخادم" };
  try {
    const response = await fetch(`${OMDAA}${path}`, {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(8_000),
    });
    const body = await response.json().catch(() => null) as any;
    const data = body?.data && typeof body.data === "object" ? body.data : body ?? {};
    const message = typeof body?.message === "string"
      ? sanitizeOmdaaWebhookDiagnostic(body.message, [key])
      : response.ok ? "تم استلام استجابة من Omdaa" : "رفض Omdaa الطلب";
    const result: WebhookProbe = { ok: response.ok && body?.success !== false, httpStatus: response.status, message };
    if (path === "/webhooks") {
      const webhook = data.webhook && typeof data.webhook === "object" ? data.webhook : {};
      const configuredUrlValue = data.webhookUrl ?? data.url ?? webhook.webhookUrl ?? webhook.url;
      const configuredUrl = typeof configuredUrlValue === "string" && configuredUrlValue.trim()
        ? configuredUrlValue.trim()
        : null;
      const expectedUrl = process.env["OMDAA_WEBHOOK_URL"]?.trim() ?? "";
      result.configured = Boolean(configuredUrl || data.configured === true);
      result.urlStatus = !configuredUrl
        ? "not_returned"
        : configuredUrl === expectedUrl ? "match" : "different";
      result.hasSecret = data.hasSecret === true;
      result.events = Array.isArray(data.events)
        ? data.events.filter((event: unknown): event is string => typeof event === "string").slice(0, 20)
        : [];
    } else if (path === "/webhooks/circuit-breaker") {
      const state = data.state ?? data.status ?? data.circuitState;
      result.state = typeof state === "string" ? state.slice(0, 40) : "غير محدد";
      result.circuitOpen = data.open === true || data.isOpen === true || data.circuitOpen === true ||
        (typeof state === "string" && state.toLowerCase() === "open");
    } else if (path === "/webhooks/stats") {
      for (const [keyName, target] of [
        ["sent", "sent"], ["totalSent", "sent"], ["delivered", "delivered"],
        ["successCount", "delivered"], ["failed", "failed"], ["failureCount", "failed"],
        ["lastStatus", "lastStatus"], ["lastStatusCode", "lastStatus"],
      ] as const) {
        const value = data[keyName];
        if (typeof value === "number" && Number.isFinite(value)) result[target] = value;
      }
    } else if (!response.ok) {
      result.message = message;
    }
    return result;
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return {
      ok: false,
      httpStatus: null,
      message: timedOut ? "انتهت مهلة الاتصال بـ Omdaa بعد 8 ثوانٍ" : "تعذر الوصول إلى Omdaa",
    };
  }
}

/** Re-registers the account webhook and runs safe provider-side delivery diagnostics. */
export const whatsappWebhookDiagnostics = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as unknown as Ctx;
    await assertOwner(ctx);
    const tenantId = await assertPaidSubscription(ctx);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: saved, error: sessionError } = await supabaseAdmin.from("tenant_whatsapp_sessions")
      .select("omdaa_session_id").eq("tenant_id", tenantId).maybeSingle();
    if (sessionError || !saved?.omdaa_session_id) {
      throw new Error("اربط جلسة واتساب أولًا قبل فحص Webhook");
    }
    // Read the provider's existing target before registration overwrites it.
    const previousProviderConfig = await probeOmdaaWebhook("/webhooks");
    let registration: { ok: boolean; message: string };
    try {
      await registerOmdaaWebhookV2();
      registration = { ok: true, message: "تم تسجيل Webhook الحساب العام لدى Omdaa، وهو مشترك بين جميع جلسات التجار" };
    } catch (error) {
      registration = {
        ok: false,
        message: error instanceof Error
          ? sanitizeOmdaaWebhookDiagnostic(error.message, [process.env["OMDAA_API_KEY"] ?? "", process.env["OMDAA_WEBHOOK_SECRET"] ?? ""])
          : "تعذر تسجيل Webhook الحساب العام لدى Omdaa",
      };
    }
    const [providerConfig, stats, circuitBreaker, testDelivery] = await Promise.all([
      probeOmdaaWebhook("/webhooks"),
      probeOmdaaWebhook("/webhooks/stats"),
      probeOmdaaWebhook("/webhooks/circuit-breaker"),
      probeOmdaaWebhook("/webhooks/test"),
    ]);
    return { registration, previousProviderConfig, providerConfig, stats, circuitBreaker, testDelivery };
  });


const OMDAA_DIAGNOSTIC_TEST_USER_ID = "230cb8cb-b57b-4c6b-8672-e25396e44b2f";
const OMDAA_DIAGNOSTIC_TEST_TENANT_ID = "2a72a75a-1205-465a-a4f1-c2cdc5011449";

function webhookProcessingReason(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  if (value.includes("Missing outer Omdaa sessionId")) return "missing_session_id";
  if (value.includes("Unknown or disconnected Omdaa session")) return "session_not_connected";
  if (value.includes("تعذر تحديد التاجر المرتبط")) return "session_lookup_failed";
  if (value.includes("AI auto-reply is disabled or paused")) return "ai_disabled";
  if (value.includes("subscription does not allow")) return "subscription_not_allowed";
  if (value.includes("Unsupported, non-text, or outgoing")) return "unsupported_message";
  if (value.includes("تعذر حفظ رسالة العميل")) return "incoming_persistence_failed";
  if (value.includes("تعذر تحميل سياق المحادثة")) return "conversation_history_failed";
  if (value.includes("تعذر قراءة إعداد الرد التلقائي")) return "ai_settings_lookup_failed";
  if (value.includes("تعذر تحميل إعدادات مساعد النشاط")) return "assistant_settings_failed";
  if (value.includes("إعدادات مساعد الذكاء الاصطناعي غير مكتملة")) return "assistant_config_missing";
  if (value.includes("AI provider failed")) return "ai_provider_error";
  if (value.includes("AI provider returned an empty")) return "ai_empty_reply";
  if (value.includes("Omdaa send rejected")) return "omdaa_send_rejected";
  if (value.includes("تعذر تحديث حالة رسالة واتساب")) return "event_update_failed";
  if (value.includes("تعذر حجز رسالة واتساب")) return "event_claim_failed";
  if (value.includes("تعذر تحميل رسالة Omdaa")) return "event_load_failed";
  if (value.includes("نتيجة إرسال رد واتساب") || value.includes("outcome is uncertain") || value.includes("send_uncertain")) return "send_uncertain";
  if (value.includes("رسالة واتساب قيد المعالجة بالفعل")) return "already_processing";
  return "processing_error";
}

/** Private diagnostics for the single platform test merchant; deliberately bypasses billing gates. */
export const getOmdaaTestAccountDiagnostics = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as unknown as Ctx & { userId?: string };
    if (ctx.userId !== OMDAA_DIAGNOSTIC_TEST_USER_ID) throw new Error("غير مسموح");
    const currentTenant = await ctx.supabase.rpc("current_tenant_id");
    if (currentTenant.error || currentTenant.data !== OMDAA_DIAGNOSTIC_TEST_TENANT_ID) {
      throw new Error("تعذر التحقق من حساب الاختبار");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
    const { data: membership, error: membershipError } = await db.from("tenant_memberships")
      .select("role,status").eq("user_id", OMDAA_DIAGNOSTIC_TEST_USER_ID)
      .eq("tenant_id", OMDAA_DIAGNOSTIC_TEST_TENANT_ID).maybeSingle();
    if (membershipError || membership?.status !== "active" || membership?.role !== "owner") {
      throw new Error("الحساب غير مؤهل لعرض تشخيص واتساب");
    }

    const { data: session, error: sessionError } = await db.from("tenant_whatsapp_sessions")
      .select("omdaa_session_id,connection_status").eq("tenant_id", OMDAA_DIAGNOSTIC_TEST_TENANT_ID).maybeSingle();
    if (sessionError) throw new Error("تعذر قراءة جلسة الاختبار");

    let attemptsQuery = db.from("omdaa_webhook_diagnostics")
      .select("id,received_at,body_bytes,signature_status,primary_signature_status,fallback_signature_status,signature_header_used,timestamp_status,timestamp_source,timestamp_age_seconds,payload_root_keys,payload_data_keys,session_id_source,message_id_present,sender_present,message_text_present,from_me_status,message_shape,message_preview,message_type,sender_masked,provider_message_id,event_name,payload_status,has_session_id,session_match_status,persistence_status,queue_status,response_status,error_code,is_test_event")
      .order("received_at", { ascending: false }).limit(20);
    attemptsQuery = attemptsQuery.or(`session_tenant_id.eq.${OMDAA_DIAGNOSTIC_TEST_TENANT_ID},session_tenant_id.is.null`);
    const [{ data: attempts, error: attemptsError }, { data: events, error: eventsError },
      { data: incoming, error: incomingError, count: incomingCount },
      { data: aiSettings, error: aiError }, premiumAccess] = await Promise.all([
      attemptsQuery,
      session?.omdaa_session_id
        ? db.from("omdaa_webhook_events_v2")
            .select("event,received_at,processing_status,processing_attempts,processed_at,last_error")
            .eq("session_id", session.omdaa_session_id).order("received_at", { ascending: false }).limit(12)
        : Promise.resolve({ data: [], error: null }),
      db.from("whatsapp_incoming_messages")
        .select("id,status,error,created_at,processed_at", { count: "exact" })
        .eq("tenant_id", OMDAA_DIAGNOSTIC_TEST_TENANT_ID).order("created_at", { ascending: false }).limit(8),
      db.from("tenant_whatsapp_ai_settings").select("enabled,paused_until")
        .eq("tenant_id", OMDAA_DIAGNOSTIC_TEST_TENANT_ID).maybeSingle(),
      getTenantPremiumAccess(db, OMDAA_DIAGNOSTIC_TEST_TENANT_ID),
    ]);
    if (attemptsError || eventsError || incomingError || aiError) {
      throw new Error("تعذر تحميل بيانات تشخيص واتساب");
    }

    return {
      session: {
        exists: Boolean(session?.omdaa_session_id),
        connected: session?.connection_status === "connected",
      },
      ai: {
        enabled: aiSettings?.enabled === true,
        paused: Boolean(aiSettings?.paused_until && new Date(aiSettings.paused_until).getTime() > Date.now()),
      },
      subscription: { allowed: premiumAccess.allowed, isTrial: premiumAccess.isTrial, trialEndsAt: premiumAccess.trialEndsAt },
      attempts: (attempts ?? []).map((row: any) => ({
        id: row.id,
        receivedAt: row.received_at,
        bodyBytes: row.body_bytes,
        signatureStatus: row.signature_status,
        primarySignatureStatus: row.primary_signature_status,
        fallbackSignatureStatus: row.fallback_signature_status,
        signatureHeaderUsed: row.signature_header_used,
        timestampStatus: row.timestamp_status,
        timestampSource: row.timestamp_source,
        timestampAgeSeconds: row.timestamp_age_seconds,
        payloadRootKeys: row.payload_root_keys ?? [],
        payloadDataKeys: row.payload_data_keys ?? [],
        sessionIdSource: row.session_id_source,
        messageIdPresent: row.message_id_present,
        senderPresent: row.sender_present,
        messageTextPresent: row.message_text_present,
        fromMeStatus: row.from_me_status,
        messageShape: row.message_shape,
        messagePreview: row.message_preview,
        messageType: row.message_type,
        senderMasked: row.sender_masked,
        providerMessageId: row.provider_message_id,
        eventName: row.event_name,
        payloadStatus: row.payload_status,
        hasSessionId: row.has_session_id,
        sessionMatchStatus: row.session_match_status,
        persistenceStatus: row.persistence_status,
        queueStatus: row.queue_status,
        responseStatus: row.response_status,
        errorCode: row.error_code,
        isTestEvent: row.is_test_event,
      })),
      events: (events ?? []).map((row: any) => ({
        event: row.event,
        receivedAt: row.received_at,
        processingStatus: row.processing_status,
        processingAttempts: row.processing_attempts,
        processedAt: row.processed_at,
        reasonCode: webhookProcessingReason(row.last_error),
      })),
      incoming: {
        count: incomingCount ?? 0,
        recent: (incoming ?? []).map((row: any) => ({
          status: row.status,
          hasError: Boolean(row.error),
          createdAt: row.created_at,
          processedAt: row.processed_at,
        })),
      },
    };
  });

const QR_NOT_READY_RETRIES = 7;
const QR_NOT_READY_DELAYS_MS = [500, 750, 1_000, 1_500, 2_000, 2_500, 3_000] as const;

function isOmdaaQrNotReady(error: unknown): boolean {
  return error instanceof OmdaaApiError &&
    error.status === 400 &&
    /qr\s*code\s*not\s*generated\s*yet/i.test(error.message);
}

async function getQrImage(sessionId: string): Promise<string> {
  const key = process.env["OMDAA_API_KEY"];
  if (!key) throw new Error("مفتاح Omdaa غير مضبوط على الخادم");

  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`${OMDAA}/sessions/${encodeURIComponent(sessionId)}/qr?format=image`, {
        headers: { Authorization: `Bearer ${key}`, Accept: "image/png, application/json" },
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new OmdaaApiError(res.status, providerError(res.status, body));
      }
      const type = res.headers.get("content-type") || "";
      if (type.includes("image/")) {
        const bytes = new Uint8Array(await res.arrayBuffer());
        let binary = "";
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return `data:${type};base64,${btoa(binary)}`;
      }
      const body = await res.json().catch(() => null) as any;
      const qr = body?.data?.qr ?? body?.data?.qrCode ?? body?.qr ?? body?.qrCode;
      if (typeof qr === "string" && qr.startsWith("data:image/")) return qr;
      throw new Error("Omdaa لم تُرجع صورة QR صالحة؛ حاول تحديث الرمز");
    } catch (error) {
      if (!isOmdaaQrNotReady(error) || attempt >= QR_NOT_READY_RETRIES) {
        if (isOmdaaQrNotReady(error)) {
          throw new Error("Omdaa استغرقت وقتًا أطول من المعتاد في تجهيز رمز QR. الجلسة محفوظة؛ انتظر قليلًا ثم اضغط تحديث رمز QR.");
        }
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, QR_NOT_READY_DELAYS_MS[attempt]));
    }
  }
}

/** Creates a replacement Omdaa session and persists it for this tenant. */
async function createOmdaaSession(tenantId: string, supabaseAdmin: any): Promise<string> {
  const created = await omdaaJson("/sessions/create", {
    method: "POST",
    body: JSON.stringify({
      deviceName: `Net Lite ${tenantId.slice(0, 8)}`,
      name: `Net Lite ${tenantId.slice(0, 8)}`,
    }),
  });
  const data = created?.data ?? created;
  const sessionId = data.sessionId ?? data.id ?? data.session?.id;
  if (typeof sessionId !== "string" || !sessionId) {
    throw new Error("Omdaa لم تُرجع رقم الجلسة بعد الإنشاء");
  }

  const saved = await supabaseAdmin.from("tenant_whatsapp_sessions").upsert({
    tenant_id: tenantId,
    omdaa_session_id: sessionId,
    connection_status: "qr_pending",
    updated_at: new Date().toISOString(),
  }, { onConflict: "tenant_id" });
  if (saved.error) throw new Error("تم إنشاء جلسة Omdaa لكن تعذر حفظ ربطها بالنشاط");
  return sessionId;
}

/** Returns the current merchant's own Omdaa session status. */
export const whatsappStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as unknown as Ctx;
    await assertOwner(ctx);
    const tenantId = await assertPaidSubscription(ctx);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const key = process.env["OMDAA_API_KEY"];
    const { data: saved, error } = await supabaseAdmin.from("tenant_whatsapp_sessions")
      .select("omdaa_session_id,connection_status,connected_phone,connected_name,last_connected_at")
      .eq("tenant_id", tenantId).maybeSingle();
    if (error) throw new Error("تعذر قراءة ربط واتساب الخاص بالنشاط");
    const base = { hasKey: !!key, hasSession: !!saved?.omdaa_session_id, connected: false, needsSetup: !saved, state: saved?.connection_status ?? "not_created", phone: saved?.connected_phone ?? "", name: saved?.connected_name ?? "", error: "" };
    if (!key) return { ...base, error: "مفتاح Omdaa غير مضبوط على الخادم" };
    if (!saved?.omdaa_session_id) return { ...base, error: "اربط رقم واتساب الخاص بنشاطك للبدء" };
    try {
      const body = await omdaaJson(`/sessions/${encodeURIComponent(saved.omdaa_session_id)}/status`, {
        signal: AbortSignal.timeout(8_000),
      });
      const d = body?.data ?? body ?? {};
      const connected = !!(d.connected ?? d.isConnected ?? (d.status === "connected"));
      const phone = String(d.user?.id ?? d.phoneNumber ?? saved.connected_phone ?? "").split(/[:@]/)[0];
      const name = String(d.user?.name ?? saved.connected_name ?? "");
      await supabaseAdmin.from("tenant_whatsapp_sessions").update({
        connection_status: connected ? "connected" : "disconnected",
        connected_phone: phone || null,
        connected_name: name || null,
        last_connected_at: connected ? new Date().toISOString() : saved.last_connected_at,
        updated_at: new Date().toISOString(),
      }).eq("tenant_id", tenantId);
      return { ...base, connected, state: d.status ?? (connected ? "connected" : "disconnected"), phone, name, error: connected ? "" : "امسح رمز QR لربط واتساب" };
    } catch (e) {
      return { ...base, error: e instanceof Error ? e.message : "تعذر فحص حالة جلسة واتساب" };
    }
  });

/** Resets Omdaa's webhook circuit breaker only after an explicit owner action. */
export const resetWhatsappWebhookCircuitBreaker = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as unknown as Ctx;
    await assertOwner(ctx);
    await assertPaidSubscription(ctx);
    const key = process.env["OMDAA_API_KEY"];
    if (!key) throw new Error("مفتاح Omdaa غير مضبوط على الخادم");
    try {
      const response = await fetch(`${OMDAA}/webhooks/circuit-breaker/reset`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
        signal: AbortSignal.timeout(8_000),
      });
      const body = await response.json().catch(() => null) as any;
      if (!response.ok || body?.success === false) {
        const message = typeof body?.message === "string"
          ? sanitizeOmdaaWebhookDiagnostic(body.message, [key, process.env["OMDAA_WEBHOOK_SECRET"] ?? ""])
          : "رفض Omdaa إعادة ضبط Circuit Breaker";
        throw new Error(`تعذر إعادة ضبط حماية Webhook لدى Omdaa (HTTP ${response.status}): ${message}`);
      }
      return { ok: true };
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("تعذر إعادة ضبط")) throw error;
      const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      throw new Error(timedOut
        ? "انتهت مهلة إعادة ضبط Webhook لدى Omdaa بعد 8 ثوانٍ"
        : "تعذر الاتصال بخدمة Omdaa لإعادة ضبط Webhook");
    }
  });

/** Creates or reuses this tenant's own Omdaa session and returns its QR image. */
export const whatsappConnect = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as unknown as Ctx;
    await assertOwner(ctx);
    const tenantId = await assertPaidSubscription(ctx);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const key = process.env["OMDAA_API_KEY"];
    if (!key) throw new Error("مفتاح Omdaa غير مضبوط على الخادم");
    const { data: saved, error } = await supabaseAdmin.from("tenant_whatsapp_sessions")
      .select("omdaa_session_id,connection_status").eq("tenant_id", tenantId).maybeSingle();
    if (error) throw new Error("تعذر قراءة جلسة واتساب الحالية");
    let sessionId = saved?.omdaa_session_id as string | undefined;
    if (!sessionId) {
      sessionId = await createOmdaaSession(tenantId, supabaseAdmin);
    } else if (saved?.connection_status !== "connected") {
      // A QR can expire while the local state remains qr_pending. Always request a fresh
      // QR for an existing, not-yet-connected session instead of reusing an old code.
      try {
        await omdaaJson(`/sessions/${encodeURIComponent(sessionId)}/qr/regenerate`, {
          method: "POST",
          body: JSON.stringify({}),
        });
      } catch (error) {
        if (!(error instanceof OmdaaApiError) || error.status !== 404) throw error;
        // The saved session was deleted at Omdaa; replace it instead of blocking reconnection.
        sessionId = await createOmdaaSession(tenantId, supabaseAdmin);
      }
    }

    let qr: string;
    try {
      qr = await getQrImage(sessionId);
    } catch (error) {
      if (!(error instanceof OmdaaApiError) || error.status !== 404) throw error;
      // A stale session ID can survive locally after it has been removed by Omdaa.
      sessionId = await createOmdaaSession(tenantId, supabaseAdmin);
      qr = await getQrImage(sessionId);
    }
    await supabaseAdmin.from("tenant_whatsapp_sessions").update({
      connection_status: "qr_pending",
      updated_at: new Date().toISOString(),
    }).eq("tenant_id", tenantId);

    let webhookWarning: string | null = null;
    if (!process.env["OMDAA_WEBHOOK_URL"]) {
      webhookWarning = "عنوان استقبال Webhook غير مضبوط على الخادم؛ قد يتصل واتساب لكن الرد التلقائي لن يستقبل الرسائل.";
    } else {
      try {
        await registerOmdaaWebhookV2();
      } catch (error) {
        // Account-level registration errors are sanitized before reaching this UI message.
        const detail = error instanceof Error ? error.message : "سبب غير معروف";
        webhookWarning = `تعذر تسجيل Webhook الحساب العام لدى Omdaa. ${detail}. اتصال QR متاح، لكن استقبال الرسائل والرد التلقائي قد لا يعملان.`;
      }
    }
    return { qr, webhookWarning };
  });

/** Logs out only the current tenant's WhatsApp session; it does not delete other sessions. */
export const whatsappDisconnect = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as unknown as Ctx;
    await assertOwner(ctx);
    const tenantId = await assertPaidSubscription(ctx);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: saved, error } = await supabaseAdmin.from("tenant_whatsapp_sessions")
      .select("omdaa_session_id").eq("tenant_id", tenantId).maybeSingle();
    if (error) throw new Error("تعذر قراءة جلسة واتساب");
    if (!saved?.omdaa_session_id) return { ok: true };
    const sessionPath = `/sessions/${encodeURIComponent(saved.omdaa_session_id)}`;
    try {
      await omdaaJson(`${sessionPath}/logout`, {
        method: "DELETE",
        signal: AbortSignal.timeout(10_000),
      });
    } catch (logoutError) {
      const timedOut = logoutError instanceof Error &&
        (logoutError.name === "TimeoutError" || logoutError.name === "AbortError");
      if (!timedOut) throw logoutError;
      // The provider may complete logout just as our request times out. Confirm the
      // remote state before changing our local record; never claim disconnection blindly.
      let remoteConnected = true;
      try {
        const statusBody = await omdaaJson(`${sessionPath}/status`, { signal: AbortSignal.timeout(5_000) });
        const remote = statusBody?.data ?? statusBody ?? {};
        remoteConnected = Boolean(remote.connected ?? remote.isConnected ?? remote.status === "connected");
      } catch {
        throw new Error("انتهت مهلة فصل واتساب ولم نتمكن من تأكيد حالة الجلسة. حدّث الحالة وحاول مرة أخرى.");
      }
      if (remoteConnected) {
        throw new Error("Omdaa لم تؤكد فصل واتساب خلال 10 ثوانٍ؛ الجلسة ما زالت متصلة. حاول مرة أخرى.");
      }
    }
    const updated = await supabaseAdmin.from("tenant_whatsapp_sessions").update({
      connection_status: "disconnected", connected_phone: null, connected_name: null, updated_at: new Date().toISOString(),
    }).eq("tenant_id", tenantId);
    if (updated.error) throw new Error("تم فصل واتساب لكن تعذر تحديث حالة الربط");
    return { ok: true };
  });

export const sendSchema = z.object({
  to: z.string().min(6).max(30),
  text: z.string().min(1).max(4000),
  kind: z.enum(["payment_request", "booking", "paid", "test", "custom"]),
  customerId: z.string().uuid().nullable().optional(),
  invoiceIds: z.array(z.string().uuid()).max(100).optional(),
});

/** Sends a WhatsApp text through this tenant's own Omdaa session. */
export const sendWhatsapp = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: z.input<typeof sendSchema>) => sendSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { getTenantWhatsappCredentials, sendOmdaa } = await import("./whatsapp.server");
    const credentials = await getTenantWhatsappCredentials(context);
    return sendOmdaa(data, context, credentials);
  });


/** Reads this merchant's WhatsApp AI auto-reply setting. Disabled by default. */
export const whatsappAiAutoReplyStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as unknown as Ctx;
    await assertOwner(ctx);
    const tenantId = await assertPaidSubscription(ctx);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await (supabaseAdmin as any).from("tenant_whatsapp_ai_settings")
      .select("enabled,paused_until").eq("tenant_id", tenantId).maybeSingle();
    if (error) throw new Error("تعذر قراءة إعداد الرد التلقائي");
    return { enabled: data?.enabled === true, pausedUntil: data?.paused_until ?? null };
  });

/** Enables or pauses AI replies for the current merchant only. */
export const setWhatsappAiAutoReply = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { enabled: boolean }) => z.object({ enabled: z.boolean() }).parse(data))
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertOwner(ctx);
    const tenantId = await assertPaidSubscription(ctx);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await (supabaseAdmin as any).from("tenant_whatsapp_ai_settings").upsert({
      tenant_id: tenantId, enabled: data.enabled, paused_until: null, updated_at: new Date().toISOString(),
    }, { onConflict: "tenant_id" });
    if (error) throw new Error("تعذر حفظ إعداد الرد التلقائي");
    return { enabled: data.enabled };
  });
