import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { getTenantPremiumAccess } from "@/lib/platform-trial.server";
import { registerOmdaaAccountWebhook } from "@/lib/whatsapp-ai/register.server";

const OMDAA = "https://omdaa.com/api/v1";

class OmdaaApiError extends Error {
  constructor(readonly status: number, message: string, readonly providerMessage = "") {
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

function providerError(status: number, _body: unknown): string {
  if (status === 401 || status === 403) return "تعذر إكمال ربط واتساب من خلال نت لايت. حاول مرة أخرى أو تواصل مع الدعم.";
  if (status === 404) return "تعذر العثور على اتصال واتساب الخاص بنشاطك. أعد الربط من خلال نت لايت.";
  return "تعذر إكمال طلب واتساب من خلال نت لايت. حاول مرة أخرى أو تواصل مع الدعم.";
}

async function omdaaJson(path: string, init: RequestInit = {}) {
  const key = process.env["OMDAA_API_KEY"];
  if (!key) throw new Error("خدمة واتساب غير متاحة حاليًا من خلال نت لايت. تواصل مع الدعم.");
  const res = await fetch(`${OMDAA}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers },
  });
  const body = await res.json().catch(() => null) as any;
  if (!res.ok || body?.success === false) throw new OmdaaApiError(res.status, providerError(res.status, body), String(body?.message ?? ""));
  return body;
}

const QR_NOT_READY_RETRIES = 7;
const QR_NOT_READY_DELAYS_MS = [500, 750, 1_000, 1_500, 2_000, 2_500, 3_000] as const;

function isOmdaaQrNotReady(error: unknown): boolean {
  return error instanceof OmdaaApiError &&
    error.status === 400 &&
    /qr\s*code\s*not\s*generated\s*yet/i.test(error.providerMessage);
}

async function getQrImage(sessionId: string): Promise<string> {
  const key = process.env["OMDAA_API_KEY"];
  if (!key) throw new Error("خدمة واتساب غير متاحة حاليًا من خلال نت لايت. تواصل مع الدعم.");

  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`${OMDAA}/sessions/${encodeURIComponent(sessionId)}/qr?format=image`, {
        headers: { Authorization: `Bearer ${key}`, Accept: "image/png, application/json" },
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new OmdaaApiError(res.status, providerError(res.status, body), String(body?.message ?? ""));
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
      throw new Error("تعذر تجهيز رمز ربط واتساب. حاول تحديث الرمز من خلال نت لايت.");
    } catch (error) {
      if (!isOmdaaQrNotReady(error) || attempt >= QR_NOT_READY_RETRIES) {
        if (isOmdaaQrNotReady(error)) {
          throw new Error("استغرق تجهيز رمز ربط واتساب وقتًا أطول من المعتاد. انتظر قليلًا ثم اضغط تحديث الرمز.");
        }
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, QR_NOT_READY_DELAYS_MS[attempt]));
    }
  }
}

async function getAssignedWhatsappConnection(tenantId: string, ownerId: string, supabaseAdmin: any) {
  const { data: assignment, error: assignmentError } = await supabaseAdmin
    .from("tenant_whatsapp_connection_assignments")
    .select("connection_id")
    .eq("tenant_id", tenantId)
    .eq("account_owner_id", ownerId)
    .maybeSingle();
  if (assignmentError) throw new Error("تعذر قراءة اتصال واتساب المخصص للقسم");
  if (!assignment) return null;
  const { data, error } = await supabaseAdmin.from("account_whatsapp_connections")
    .select("id,omdaa_session_id,connection_status,connected_phone,connected_name,last_connected_at")
    .eq("id", assignment.connection_id).eq("owner_id", ownerId).maybeSingle();
  if (error) throw new Error("تعذر قراءة اتصال واتساب الخاص بالحساب");
  return data;
}

/** Creates a new account-owned Omdaa connection and assigns it only to the selected section. */
async function createOmdaaSession(tenantId: string, ownerId: string, supabaseAdmin: any): Promise<string> {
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
    throw new Error("تعذر إنشاء اتصال واتساب. حاول مرة أخرى من خلال نت لايت.");
  }
  const saved = await supabaseAdmin.from("account_whatsapp_connections").insert({
    owner_id: ownerId,
    omdaa_session_id: sessionId,
    connection_status: "qr_pending",
    updated_at: new Date().toISOString(),
  }).select("id").single();
  if (saved.error || !saved.data?.id) throw new Error("تعذر حفظ اتصال واتساب بالحساب. حاول مرة أخرى.");
  const assigned = await supabaseAdmin.from("tenant_whatsapp_connection_assignments").upsert({
    tenant_id: tenantId,
    account_owner_id: ownerId,
    connection_id: saved.data.id,
    updated_at: new Date().toISOString(),
  }, { onConflict: "tenant_id" });
  if (assigned.error) throw new Error("تم إنشاء الاتصال لكن تعذر تخصيصه للقسم؛ حدّث الصفحة وحاول مرة أخرى.");
  // The bot receiver is fed by one account-wide Omdaa webhook. Registering it is
  // idempotent and best-effort: a failure must never block connecting a number.
  const registration = await registerOmdaaAccountWebhook();
  if (!registration.registered) console.warn("[Omdaa webhook] not registered", registration.reason);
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
    const auth = await (ctx.supabase as any).auth.getUser();
    const ownerId = auth.data?.user?.id;
    if (auth.error || !ownerId) throw new Error("انتهت جلسة الدخول");
    const saved = await getAssignedWhatsappConnection(tenantId, ownerId, supabaseAdmin);
    const key = process.env["OMDAA_API_KEY"];
    const base = { hasKey: !!key, hasSession: !!saved?.omdaa_session_id, connected: false, needsSetup: !saved, state: saved?.connection_status ?? "not_created", phone: saved?.connected_phone ?? "", name: saved?.connected_name ?? "", error: "" };
    if (!key) return { ...base, error: "خدمة واتساب غير متاحة حاليًا من خلال نت لايت. تواصل مع الدعم." };
    if (!saved?.omdaa_session_id) return { ...base, error: "اربط رقم واتساب الخاص بنشاطك للبدء" };
    try {
      const body = await omdaaJson(`/sessions/${encodeURIComponent(saved.omdaa_session_id)}/status`, {
        signal: AbortSignal.timeout(8_000),
      });
      const d = body?.data ?? body ?? {};
      const connected = !!(d.connected ?? d.isConnected ?? (d.status === "connected"));
      const phone = String(d.user?.id ?? d.phoneNumber ?? saved.connected_phone ?? "").split(/[:@]/)[0];
      const name = String(d.user?.name ?? saved.connected_name ?? "");
      await supabaseAdmin.from("account_whatsapp_connections").update({
        connection_status: connected ? "connected" : "disconnected",
        connected_phone: phone || null,
        connected_name: name || null,
        last_connected_at: connected ? new Date().toISOString() : saved.last_connected_at,
        updated_at: new Date().toISOString(),
      }).eq("id", saved.id).eq("owner_id", ownerId);
      return { ...base, connected, state: d.status ?? (connected ? "connected" : "disconnected"), phone, name, error: connected ? "" : "امسح رمز QR لربط واتساب" };
    } catch (e) {
      return { ...base, error: e instanceof Error ? e.message : "تعذر فحص حالة جلسة واتساب" };
    }
  });

export const listWhatsappConnections = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as unknown as Ctx;
    await assertOwner(ctx);
    const tenantId = await assertPaidSubscription(ctx);
    const auth = await (ctx.supabase as any).auth.getUser();
    const ownerId = auth.data?.user?.id;
    if (auth.error || !ownerId) throw new Error("انتهت جلسة الدخول");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: currentAssignment, error: currentError } = await supabaseAdmin
      .from("tenant_whatsapp_connection_assignments").select("connection_id")
      .eq("tenant_id", tenantId).eq("account_owner_id", ownerId).maybeSingle();
    if (currentError) throw new Error("تعذر قراءة تخصيص اتصال واتساب الحالي");
    const { data, error } = await supabaseAdmin.from("account_whatsapp_connections")
      .select("id,connection_status,connected_phone,connected_name,created_at")
      .eq("owner_id", ownerId).order("created_at", { ascending: false }).limit(20);
    if (error) throw new Error("تعذر تحميل اتصالات واتساب الخاصة بالحساب");
    return (data ?? []).map((item: any) => ({ ...item, assignedToCurrent: item.id === currentAssignment?.connection_id }));
  });

export const assignWhatsappConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { connectionId: string }) => z.object({ connectionId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertOwner(ctx);
    const tenantId = await assertPaidSubscription(ctx);
    const auth = await (ctx.supabase as any).auth.getUser();
    const ownerId = auth.data?.user?.id;
    if (auth.error || !ownerId) throw new Error("انتهت جلسة الدخول");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: membership, error: membershipError } = await supabaseAdmin.from("tenant_memberships")
      .select("tenant_id").eq("tenant_id", tenantId).eq("user_id", ownerId).eq("role", "owner").eq("status", "active").maybeSingle();
    if (membershipError || !membership) throw new Error("لا تملك صلاحية تخصيص اتصال واتساب لهذا القسم");
    const { data: connection, error: connectionError } = await supabaseAdmin.from("account_whatsapp_connections")
      .select("id").eq("id", data.connectionId).eq("owner_id", ownerId).maybeSingle();
    if (connectionError || !connection) throw new Error("اتصال واتساب غير تابع لحسابك");
    const { error } = await supabaseAdmin.from("tenant_whatsapp_connection_assignments").upsert({
      tenant_id: tenantId, account_owner_id: ownerId, connection_id: connection.id, updated_at: new Date().toISOString(),
    }, { onConflict: "tenant_id" });
    if (error) throw new Error("تعذر تخصيص اتصال واتساب للقسم");
    return { ok: true };
  });

/** Creates or reuses this tenant's own Omdaa session and returns its QR image. */
export const whatsappConnect = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as unknown as Ctx;
    await assertOwner(ctx);
    const tenantId = await assertPaidSubscription(ctx);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const auth = await (ctx.supabase as any).auth.getUser();
    const ownerId = auth.data?.user?.id;
    if (auth.error || !ownerId) throw new Error("انتهت جلسة الدخول");
    const key = process.env["OMDAA_API_KEY"];
    if (!key) throw new Error("خدمة واتساب غير متاحة حاليًا من خلال نت لايت. تواصل مع الدعم.");
    const saved = await getAssignedWhatsappConnection(tenantId, ownerId, supabaseAdmin);
    let sessionId = saved?.omdaa_session_id as string | undefined;
    if (!sessionId) {
      sessionId = await createOmdaaSession(tenantId, ownerId, supabaseAdmin);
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
        sessionId = await createOmdaaSession(tenantId, ownerId, supabaseAdmin);
      }
    }

    let qr: string;
    try {
      qr = await getQrImage(sessionId);
    } catch (error) {
      if (!(error instanceof OmdaaApiError) || error.status !== 404) throw error;
      // A stale session ID can survive locally after it has been removed by Omdaa.
      sessionId = await createOmdaaSession(tenantId, ownerId, supabaseAdmin);
      qr = await getQrImage(sessionId);
    }
    const refreshed = await getAssignedWhatsappConnection(tenantId, ownerId, supabaseAdmin);
    if (refreshed) await supabaseAdmin.from("account_whatsapp_connections").update({
      connection_status: "qr_pending",
      updated_at: new Date().toISOString(),
    }).eq("id", refreshed.id).eq("owner_id", ownerId);

    return { qr };
  });

/** Logs out only the current tenant's WhatsApp session; it does not delete other sessions. */
export const whatsappDisconnect = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as unknown as Ctx;
    await assertOwner(ctx);
    const tenantId = await assertPaidSubscription(ctx);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const auth = await (ctx.supabase as any).auth.getUser();
    const ownerId = auth.data?.user?.id;
    if (auth.error || !ownerId) throw new Error("انتهت جلسة الدخول");
    const saved = await getAssignedWhatsappConnection(tenantId, ownerId, supabaseAdmin);
    if (!saved?.omdaa_session_id) return { ok: true };
    const { count, error: countError } = await supabaseAdmin.from("tenant_whatsapp_connection_assignments")
      .select("tenant_id", { count: "exact", head: true }).eq("connection_id", saved.id);
    if (countError) throw new Error("تعذر التحقق من الأقسام التي تستخدم اتصال واتساب");
    if ((count ?? 0) > 1) {
      const removed = await supabaseAdmin.from("tenant_whatsapp_connection_assignments").delete()
        .eq("tenant_id", tenantId).eq("account_owner_id", ownerId);
      if (removed.error) throw new Error("تعذر إلغاء تخصيص واتساب من القسم الحالي");
      return { ok: true, unlinkedOnly: true };
    }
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
        throw new Error("لم نتمكن من تأكيد فصل واتساب. حدّث الحالة وحاول مرة أخرى من خلال نت لايت.");
      }
    }
    const updated = await supabaseAdmin.from("account_whatsapp_connections").update({
      connection_status: "disconnected", connected_phone: null, connected_name: null, updated_at: new Date().toISOString(),
    }).eq("id", saved.id).eq("owner_id", ownerId);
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
