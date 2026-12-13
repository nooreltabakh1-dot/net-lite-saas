import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { registerOmdaaWebhookV2 } from "@/lib/omdaa-webhook-v2.server";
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

async function getQrImage(sessionId: string) {
  const key = process.env["OMDAA_API_KEY"];
  const res = await fetch(`${OMDAA}/sessions/${encodeURIComponent(sessionId)}/qr?format=image`, {
    headers: { Authorization: `Bearer ${key}`, Accept: "image/png, application/json" },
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
      const body = await omdaaJson(`/sessions/${encodeURIComponent(saved.omdaa_session_id)}/status`);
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
        // Registration errors are sanitized in the helper before reaching this UI message.
        const detail = error instanceof Error ? error.message : "سبب غير معروف";
        webhookWarning = `تعذر تسجيل Webhook لدى Omdaa. ${detail}. اتصال QR متاح، لكن استقبال الرسائل والرد التلقائي قد لا يعملان.`;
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
    await omdaaJson(`/sessions/${encodeURIComponent(saved.omdaa_session_id)}/logout`, { method: "DELETE" });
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
