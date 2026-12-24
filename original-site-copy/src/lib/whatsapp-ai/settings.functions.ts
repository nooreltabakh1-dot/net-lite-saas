import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { getTenantPremiumAccess } from "@/lib/platform-trial.server";
import { describeLastMessage, type LastMessageView } from "./last-message";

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

export const whatsappAiStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SwitchResult> => {
    const scope = await resolveTenant(context as unknown as Ctx);
    if ("error" in scope) return { ok: false, enabled: false, error: scope.error };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await (supabaseAdmin as any)
      .from("tenant_whatsapp_ai_settings")
      .select("enabled")
      .eq("tenant_id", scope.tenantId)
      .maybeSingle();
    if (error) {
      console.error("[WhatsApp AI switch] read failed", error.code ?? "", error.message ?? "");
      return { ok: false, enabled: false, error: READ_FAILED };
    }
    return { ok: true, enabled: data?.enabled === true, error: "" };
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

    // The row stays visible on every plan; the switch says why it will not
    // turn on, at the moment it is tapped, instead of failing later in silence.
    let allowed = false;
    try {
      const access = await getTenantPremiumAccess((context as unknown as Ctx).supabase, scope.tenantId);
      allowed = access.allowed;
    } catch (error) {
      console.error("[WhatsApp AI switch] plan lookup failed", error instanceof Error ? error.message : "unknown");
      return { ok: false, enabled: false, error: "تعذر التحقق من اشتراك النشاط؛ حاول مرة أخرى" };
    }
    if (!allowed && wanted) {
      return {
        ok: false,
        enabled: false,
        error: "الرد التلقائي بالذكاء الاصطناعي متاح مع الاشتراك المدفوع. جدّد الاشتراك من صفحة اشتراك المنصة.",
      };
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;

    // Turning it on speaks for the whole merchant: a customer does not know
    // which section they reached, so every section he owns starts answering.
    // Turning it off is a decision about the section he is looking at only.
    let targets = [scope.tenantId];
    if (wanted) {
      const auth = await (context as unknown as Ctx).supabase.auth.getUser();
      const ownerId = auth.data?.user?.id;
      if (ownerId) {
        const sections = await db
          .from("tenant_memberships")
          .select("tenant_id")
          .eq("user_id", ownerId)
          .eq("status", "active");
        if (sections.error) {
          console.error("[WhatsApp AI switch] section list failed", sections.error.code ?? "", sections.error.message ?? "");
          return { ok: false, enabled: false, error: WRITE_FAILED };
        }
        targets = [
          ...new Set([scope.tenantId, ...((sections.data ?? []) as { tenant_id: string }[]).map((row) => row.tenant_id)]),
        ];
      }
    }

    const now = new Date().toISOString();
    const { error } = await db
      .from("tenant_whatsapp_ai_settings")
      .upsert(
        targets.map((tenantId) => ({ tenant_id: tenantId, enabled: wanted, updated_at: now })),
        { onConflict: "tenant_id" },
      );
    if (error) {
      console.error("[WhatsApp AI switch] write failed", error.code ?? "", error.message ?? "");
      return { ok: false, enabled: !wanted, error: WRITE_FAILED };
    }
    // Read it back so the switch shows what is actually stored, not what was clicked.
    const stored = await db
      .from("tenant_whatsapp_ai_settings")
      .select("enabled")
      .eq("tenant_id", scope.tenantId)
      .maybeSingle();
    if (stored.error) {
      console.error("[WhatsApp AI switch] read-back failed", stored.error.code ?? "", stored.error.message ?? "");
      return { ok: true, enabled: wanted, error: "" };
    }
    return { ok: true, enabled: stored.data?.enabled === true, error: "" };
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
