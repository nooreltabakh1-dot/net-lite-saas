import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { getTenantPremiumAccess } from "@/lib/platform-trial.server";
import { normalizeEgyptPhone } from "@/lib/rules";
import { selectFamilyBroadcastRecipients, type FamilyBroadcastCandidate } from "@/lib/family-broadcast";

/**
 * Sends one message to every customer of a family line ("خط عائلة").
 * It reuses the app's existing WhatsApp batch machinery: the same
 * assistant_actions / assistant_recipients queue, the same per-tenant Omdaa
 * connection lookup and the same sendOmdaa path a normal message uses.
 */

type Ctx = {
  supabase: {
    rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: any; error?: any }>;
    from: (table: string) => any;
  };
  userId: string;
};

/** How many recipients one batch call sends; the client keeps calling until nothing is pending. */
const BATCH_SIZE = 5;
/** Errors that mean the tenant's WhatsApp link itself is broken, so the rest of the run must stop. */
const CONNECTION_ERROR = /تعذر إكمال طلب واتساب|تعذر العثور على اتصال واتساب|خدمة واتساب غير متاحة|تعذر الوصول إلى خدمة واتساب|اربط رقم واتساب/;

async function assertOwner(context: Ctx) {
  const { data } = await context.supabase.rpc("is_tenant_admin");
  if (!data) throw new Error("غير مسموح");
}

async function currentTenantId(context: Ctx): Promise<string> {
  const tenant = await context.supabase.rpc("current_tenant_id");
  if (tenant.error || !tenant.data) throw new Error("تعذر تحديد النشاط الحالي");
  return tenant.data as string;
}

/** Reads the section's assigned WhatsApp connection without throwing when it is missing. */
async function loadConnection(userId: string, tenantId: string): Promise<{ connected: boolean; phone: string }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const admin = supabaseAdmin as any;
  const { data: assignment, error } = await admin
    .from("tenant_whatsapp_connection_assignments")
    .select("connection_id")
    .eq("tenant_id", tenantId)
    .eq("account_owner_id", userId)
    .maybeSingle();
  if (error) throw new Error("تعذر قراءة تخصيص واتساب للقسم");
  if (!assignment) return { connected: false, phone: "" };
  const { data, error: connectionError } = await admin
    .from("account_whatsapp_connections")
    .select("omdaa_session_id,connection_status,connected_phone")
    .eq("id", assignment.connection_id)
    .eq("owner_id", userId)
    .maybeSingle();
  if (connectionError) throw new Error("تعذر قراءة اتصال واتساب الخاص بالحساب");
  return {
    connected: Boolean(data?.omdaa_session_id) && data?.connection_status === "connected",
    phone: String(data?.connected_phone ?? ""),
  };
}

/** Every customer line that carries this family number, with the states the selection needs. */
async function loadFamilyMembers(context: Ctx, groupNumber: string): Promise<FamilyBroadcastCandidate[]> {
  // Read the lines first and the customers second: filtering an embedded resource
  // (subscriptions.family_number) through PostgREST fails here, so this asks each
  // table for exactly what it needs instead.
  const lines = await context.supabase
    .from("subscriptions")
    .select("id,customer_id,status,family_number")
    .eq("family_number", groupNumber);
  if (lines.error) throw new Error("تعذر تحميل خطوط خط العائلة");
  const rows = (lines.data ?? []) as Array<{ customer_id: string; status: string }>;
  const customerIds = [...new Set(rows.map((row) => row.customer_id).filter(Boolean))];
  if (customerIds.length === 0) return [];
  const customers = await context.supabase
    .from("customers")
    .select("id,name,status,whatsapp_number")
    .in("id", customerIds);
  if (customers.error) throw new Error("تعذر تحميل عملاء خط العائلة");
  const byId = new Map(
    ((customers.data ?? []) as Array<{ id: string; name: string | null; status: string; whatsapp_number: string | null }>).map((customer) => [customer.id, customer]),
  );
  return rows.flatMap((line) => {
    const customer = byId.get(line.customer_id);
    if (!customer) return [];
    return [{
      customerId: customer.id,
      name: customer.name ?? "",
      phone: customer.whatsapp_number ?? "",
      customerStatus: customer.status,
      lineStatus: line.status,
    }];
  });
}

/** Real recipients and real blockers, read before anything is sent. */
export const familyBroadcastPreview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { groupNumber: string }) => z.object({ groupNumber: z.string().trim().min(1).max(40) }).parse(input))
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertOwner(ctx);
    const tenantId = await currentTenantId(ctx);
    const [connection, selection, settings, access] = await Promise.all([
      loadConnection(ctx.userId, tenantId),
      loadFamilyMembers(ctx, data.groupNumber).then(selectFamilyBroadcastRecipients),
      ctx.supabase.from("tenant_settings").select("whatsapp_direct").maybeSingle(),
      getTenantPremiumAccess(ctx.supabase, tenantId),
    ]);
    const directEnabled = settings?.data?.whatsapp_direct !== false;
    let blockedReason = "";
    if (!access.allowed) blockedReason = "انتهت التجربة المجانية. إرسال واتساب متاح بالاشتراك المدفوع.";
    else if (!connection.connected) blockedReason = "واتساب غير مربوط لهذا القسم. اربط رقم واتساب من الإعدادات أولًا.";
    else if (!directEnabled) blockedReason = "الإرسال المباشر مغلق في إعدادات واتساب. افتحه من الإعدادات أولًا.";
    else if (selection.recipients.length === 0) blockedReason = "لا يوجد عملاء نشطون بأرقام واتساب صحيحة في هذا الخط.";
    return {
      recipients: selection.recipients,
      skipped: selection.skipped,
      duplicates: selection.duplicates,
      connected: connection.connected,
      connectionPhone: connection.phone,
      directEnabled,
      premiumAllowed: access.allowed,
      blockedReason,
    };
  });

/** Creates the durable per-recipient queue for this broadcast. Nothing is sent here. */
export const startFamilyBroadcast = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { groupNumber: string; text: string }) =>
    z.object({ groupNumber: z.string().trim().min(1).max(40), text: z.string().trim().min(1).max(4000) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertOwner(ctx);
    const tenantId = await currentTenantId(ctx);
    const connection = await loadConnection(ctx.userId, tenantId);
    if (!connection.connected) throw new Error("واتساب غير مربوط لهذا القسم. اربط رقم واتساب من الإعدادات أولًا.");
    const access = await getTenantPremiumAccess(ctx.supabase, tenantId);
    if (!access.allowed) throw new Error("انتهت التجربة المجانية. إرسال واتساب متاح بالاشتراك المدفوع.");
    const settings = await ctx.supabase.from("tenant_settings").select("whatsapp_direct").maybeSingle();
    if (settings?.data?.whatsapp_direct === false) throw new Error("الإرسال المباشر مغلق في إعدادات واتساب. افتحه من الإعدادات أولًا.");
    const { recipients } = selectFamilyBroadcastRecipients(await loadFamilyMembers(ctx, data.groupNumber));
    if (recipients.length === 0) throw new Error("لا يوجد عملاء نشطون بأرقام واتساب صحيحة في هذا الخط.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;
    const action = await admin
      .from("assistant_actions")
      .insert({
        tenant_id: tenantId,
        owner_id: ctx.userId,
        thread_id: crypto.randomUUID(),
        kind: "send_whatsapp",
        state: "confirmed",
        payload: { source: "family_broadcast", group_number: data.groupNumber },
        preview: {
          title: `رسالة لكل عملاء خط العائلة ${data.groupNumber}`,
          detail: "لن تُرسل أي رسالة قبل الضغط على إرسال. النجاح هنا يعني قبول الرسالة للإرسال، وليس إثبات وصولها.",
          count: recipients.length,
          recipients: recipients.map((recipient) => ({ name: recipient.name, phone: recipient.phone, text: data.text })),
        },
      })
      .select("id")
      .single();
    if (action.error || !action.data?.id) throw new Error("تعذر تجهيز قائمة المستلمين؛ لم تُرسل أي رسالة");
    const saved = await admin.from("assistant_recipients").insert(
      recipients.map((recipient) => ({
        action_id: action.data.id,
        tenant_id: tenantId,
        customer_id: recipient.customerId,
        customer_name: recipient.name,
        phone: recipient.phone,
        body: data.text,
        kind: "custom",
        invoice_ids: [],
      })),
    );
    if (saved.error) {
      await admin.from("assistant_actions").update({ state: "failed", error: "تعذر حفظ المستلمين" }).eq("id", action.data.id);
      throw new Error("تعذر حفظ قائمة المستلمين؛ لم تُرسل أي رسالة");
    }
    return { actionId: action.data.id as string, count: recipients.length };
  });

/** Sends the next few pending recipients and returns the honest running report. */
export const sendFamilyBroadcastBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { actionId: string }) => z.object({ actionId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertOwner(ctx);
    const action = await ctx.supabase.from("assistant_actions").select("id,kind").eq("id", data.actionId).eq("owner_id", ctx.userId).maybeSingle();
    if (action.error || !action.data || action.data.kind !== "send_whatsapp") throw new Error("طلب الإرسال غير موجود");
    const { getTenantWhatsappCredentials, sendOmdaa } = await import("./whatsapp.server");
    const credentials = await getTenantWhatsappCredentials(ctx as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;
    await admin.from("assistant_actions").update({ state: "running" }).eq("id", data.actionId);
    const pending = await ctx.supabase
      .from("assistant_recipients")
      .select("id,customer_id,phone,body")
      .eq("action_id", data.actionId)
      .eq("state", "pending")
      .order("id")
      .limit(BATCH_SIZE);
    if (pending.error) throw new Error("تعذر قراءة المستلمين");
    let stoppedReason = "";
    for (const row of (pending.data ?? []) as Array<{ id: string; customer_id: string; phone: string; body: string }>) {
      if (stoppedReason) break;
      const claim = await admin.from("assistant_recipients").update({ state: "sending" }).eq("id", row.id).eq("state", "pending").select("id").maybeSingle();
      if (claim.error) throw new Error("تعذر حجز محاولة الإرسال");
      if (!claim.data) continue;
      const current = await ctx.supabase.from("customers").select("whatsapp_number").eq("id", row.customer_id).maybeSingle();
      if (current.error || !current.data || normalizeEgyptPhone(current.data.whatsapp_number) !== row.phone) {
        await admin.from("assistant_recipients").update({ state: "failed", error: "تغير رقم واتساب العميل بعد تجهيز الرسالة؛ لم تُرسل" }).eq("id", row.id);
        continue;
      }
      const result = await sendOmdaa({ to: row.phone, text: row.body, kind: "custom", customerId: row.customer_id }, ctx as never, credentials);
      const uncertain = "uncertain" in result && result.uncertain === true;
      const state = result.ok ? "accepted" : uncertain ? "unknown" : "failed";
      const saved = await admin.from("assistant_recipients").update({ state, error: result.error || null, sent_at: result.ok ? new Date().toISOString() : null }).eq("id", row.id);
      if (saved.error) throw new Error("تعذر حفظ نتيجة الإرسال؛ لا تعِد المحاولة قبل مراجعة السجل");
      if (!result.ok && CONNECTION_ERROR.test(result.error)) stoppedReason = result.error;
    }
    const rows = await ctx.supabase
      .from("assistant_recipients")
      .select("state,customer_name,phone,error")
      .eq("action_id", data.actionId);
    if (rows.error) throw new Error("تعذر قراءة تقرير الإرسال");
    const all = (rows.data ?? []) as Array<{ state: string; customer_name: string; phone: string; error: string | null }>;
    const count = (state: string) => all.filter((row) => row.state === state).length;
    const accepted = count("accepted");
    const failed = count("failed");
    const unknown = count("unknown") + count("sending");
    const pendingCount = count("pending");
    const done = pendingCount === 0;
    if (done) {
      await admin.from("assistant_actions").update({
        state: "completed",
        result: { accepted, failed, unknown },
      }).eq("id", data.actionId);
    }
    return {
      accepted,
      failed,
      unknown,
      pending: pendingCount,
      done,
      stoppedReason,
      failures: all.filter((row) => row.state === "failed").map((row) => ({ name: row.customer_name, phone: row.phone, error: row.error ?? "" })),
    };
  });
