import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { getTenantPremiumAccess } from "@/lib/platform-trial.server";
import { describeLastMessage, type LastMessageView } from "./last-message";
import { numberSwitchState, sectionsOnNumber, type ConnectionAssignment } from "./switch";

/**
 * The merchant's single control for the WhatsApp AI auto-reply.
 *
 * One boolean per section, off by default. There is deliberately nothing else
 * to configure: no per-conversation switches, no per-customer settings.
 *
 * These handlers never throw. A thrown error inside a server function becomes
 * a generic failure in the app, which is useless to the merchant and to us, so
 * every outcome comes back as { ok, enabled, error } and the real reason is
 * logged server-side where the worker log can show it.
 */

type Ctx = {
  supabase: {
    rpc: (fn: "is_tenant_admin" | "current_tenant_id") => PromiseLike<{ data: any; error?: any }>;
    from: (table: string) => any;
    auth: { getUser: () => PromiseLike<{ data?: { user?: { id?: string } | null }; error?: any }> };
  };
};

type SwitchResult = { ok: boolean; enabled: boolean; error: string };

const READ_FAILED = "تعذر قراءة إعداد الرد التلقائي";
const WRITE_FAILED = "تعذر حفظ إعداد الرد التلقائي";
const NOT_ADMIN = "غير مسموح";

/** Resolves the section the request is acting on, or an Arabic reason. */
async function resolveTenant(context: Ctx): Promise<{ tenantId: string } | { error: string }> {
  const admin = await context.supabase.rpc("is_tenant_admin");
  if (admin.error) {
    console.error("[WhatsApp AI switch] tenant admin check failed", String(admin.error.message ?? admin.error));
    return { error: NOT_ADMIN };
  }
  if (!admin.data) return { error: NOT_ADMIN };
  const tenant = await context.supabase.rpc("current_tenant_id");
  if (tenant.error) {
    console.error("[WhatsApp AI switch] tenant lookup failed", String(tenant.error.message ?? tenant.error));
    return { error: "تعذر تحديد النشاط الحالي" };
  }
  if (!tenant.data) return { error: "تعذر تحديد النشاط الحالي" };
  return { tenantId: tenant.data as string };
}

const NUMBER_READ_FAILED = "تعذر قراءة أقسام الرقم";

/**
 * The sections that share this section's WhatsApp number.
 *
 * The switch is one control for one number, so every read and every write
 * covers the whole number, not only the section the merchant is looking at.
 */
async function numberSections(db: any, tenantId: string): Promise<{ sections: string[] } | { error: string }> {
  const own = await db
    .from("tenant_whatsapp_connection_assignments")
    .select("tenant_id,connection_id")
    .eq("tenant_id", tenantId);
  if (own.error) {
    console.error("[WhatsApp AI switch] assignment read failed", own.error.code ?? "", own.error.message ?? "");
    return { error: NUMBER_READ_FAILED };
  }
  const rows = (own.data ?? []) as ConnectionAssignment[];
  if (!rows.length) return { sections: [tenantId] };
  const connectionIds = [...new Set(rows.map((row) => row.connection_id))];
  const all = await db
    .from("tenant_whatsapp_connection_assignments")
    .select("tenant_id,connection_id")
    .in("connection_id", connectionIds);
  if (all.error) {
    console.error("[WhatsApp AI switch] number sections read failed", all.error.code ?? "", all.error.message ?? "");
    return { error: NUMBER_READ_FAILED };
  }
  return { sections: sectionsOnNumber(tenantId, (all.data ?? []) as ConnectionAssignment[]) };
}

/** Reads the stored rows for the whole number and says what the number will do. */
async function storedNumberState(db: any, sections: string[]): Promise<boolean | null> {
  const { data, error } = await db
    .from("tenant_whatsapp_ai_settings")
    .select("tenant_id,enabled")
    .in("tenant_id", sections);
  if (error) {
    console.error("[WhatsApp AI switch] read failed", error.code ?? "", error.message ?? "");
    return null;
  }
  return numberSwitchState((data ?? []) as { tenant_id: string; enabled: boolean }[], sections);
}

export const whatsappAiStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SwitchResult> => {
    const scope = await resolveTenant(context as unknown as Ctx);
    if ("error" in scope) return { ok: false, enabled: false, error: scope.error };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
    const number = await numberSections(db, scope.tenantId);
    if ("error" in number) return { ok: false, enabled: false, error: number.error };
    const enabled = await storedNumberState(db, number.sections);
    if (enabled === null) return { ok: false, enabled: false, error: READ_FAILED };
    return { ok: true, enabled, error: "" };
  });

export const setWhatsappAiEnabled = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  // Pass-through only: validation happens in the handler so a bad payload comes
  // back as a readable result instead of a thrown 500.
  .inputValidator((input: { enabled?: unknown }) => input)
  .handler(async ({ data, context }): Promise<SwitchResult> => {
    const wanted = (data as { enabled?: unknown } | undefined)?.enabled;
    if (typeof wanted !== "boolean") {
      return { ok: false, enabled: false, error: WRITE_FAILED };
    }
    const scope = await resolveTenant(context as unknown as Ctx);
    if ("error" in scope) return { ok: false, enabled: false, error: scope.error };

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;

    // The sections sharing this section's number. One switch covers the whole
    // number, in both directions: the customer who writes to it cannot tell the
    // sections apart, so a half-off number is not a state the merchant can mean.
    const number = await numberSections(db, scope.tenantId);
    if ("error" in number) return { ok: false, enabled: false, error: number.error };
    const targets = number.sections;

    // Turning it on still needs a paid plan. Turning it off never does: a
    // merchant must always be able to silence his own number, whatever state
    // his subscription is in.
    if (wanted) {
      let allowed = false;
      try {
        const access = await getTenantPremiumAccess((context as unknown as Ctx).supabase, scope.tenantId);
        allowed = access.allowed;
      } catch (error) {
        console.error("[WhatsApp AI switch] plan lookup failed", error instanceof Error ? error.message : "unknown");
        return { ok: false, enabled: false, error: "تعذر التحقق من اشتراك النشاط؛ حاول مرة أخرى" };
      }
      if (!allowed) {
        const stored = await storedNumberState(db, targets);
        return {
          ok: false,
          enabled: stored === true,
          error: "الرد التلقائي بالذكاء الاصطناعي متاح مع الاشتراك المدفوع. جدّد الاشتراك من صفحة اشتراك المنصة.",
        };
      }
    }

    const now = new Date().toISOString();
    const { error } = await db
      .from("tenant_whatsapp_ai_settings")
      .upsert(
        targets.map((tenantId) => ({ tenant_id: tenantId, enabled: wanted, updated_at: now })),
        { onConflict: "tenant_id" },
      );

    // Whatever happened, the switch reports what is stored for the number, never
    // what was clicked: a switch that shows off while the bot still answers is
    // the exact failure this control exists to prevent.
    const stored = await storedNumberState(db, targets);
    if (error) {
      console.error("[WhatsApp AI switch] write failed", error.code ?? "", error.message ?? "");
      return { ok: false, enabled: stored === true, error: WRITE_FAILED };
    }
    if (stored === null) {
      return { ok: false, enabled: false, error: READ_FAILED };
    }
    return { ok: true, enabled: stored, error: "" };
  });

export type LastMessageResult = {
  ok: boolean;
  error: string;
  message: LastMessageView | null;
};

const LAST_READ_FAILED = "تعذر قراءة آخر رسالة على واتساب";

/**
 * The last message that arrived on WhatsApp for this section, read-only.
 *
 * Scope is the number's own sections: every section assigned to the same
 * connection. A message can only be in that list if it arrived on the merchant's
 * number, so another merchant's conversation can never surface here.
 */
export const whatsappAiLastMessage = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<LastMessageResult> => {
    const scope = await resolveTenant(context as unknown as Ctx);
    if ("error" in scope) return { ok: false, error: scope.error, message: null };

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;

    const auth = await (context as unknown as Ctx).supabase.auth.getUser();
    const ownerId = auth.data?.user?.id;
    if (!ownerId) return { ok: false, error: LAST_READ_FAILED, message: null };

    // The connections this merchant's account owns - the same ones the WhatsApp
    // panel above is showing. Scoping by owner means a message can only appear
    // here if it arrived on this merchant's own number.
    const connections = await db
      .from("account_whatsapp_connections")
      .select("id")
      .eq("owner_id", ownerId);
    if (connections.error) {
      console.error("[WhatsApp AI card] connection read failed", connections.error.code ?? "", connections.error.message ?? "");
      return { ok: false, error: LAST_READ_FAILED, message: null };
    }
    const connectionIds = ((connections.data ?? []) as { id: string }[]).map((row) => row.id);
    if (!connectionIds.length) return { ok: true, error: "", message: null };

    // Every section assigned to those connections: one number serving two of
    // the merchant's sections is one conversation, not two.
    const assigned = await db
      .from("tenant_whatsapp_connection_assignments")
      .select("tenant_id")
      .in("connection_id", connectionIds)
      // Only this account's own sections: a connection that somehow carries
      // another merchant's section must never surface that merchant's message.
      .eq("account_owner_id", ownerId);
    if (assigned.error) {
      console.error("[WhatsApp AI card] section read failed", assigned.error.code ?? "", assigned.error.message ?? "");
      return { ok: false, error: LAST_READ_FAILED, message: null };
    }
    const sectionIds = [
      ...new Set([scope.tenantId, ...((assigned.data ?? []) as { tenant_id: string }[]).map((row) => row.tenant_id)]),
    ];

    const last = await db
      .from("whatsapp_incoming_messages")
      .select("from_number,body,status,error,reply_body,created_at")
      .in("tenant_id", sectionIds)
      .order("created_at", { ascending: false })
      .limit(1);
    if (last.error) {
      console.error("[WhatsApp AI card] message read failed", last.error.code ?? "", last.error.message ?? "");
      return { ok: false, error: LAST_READ_FAILED, message: null };
    }
    return { ok: true, error: "", message: describeLastMessage(((last.data ?? []) as Record<string, unknown>[])[0] ?? null) };
  });
