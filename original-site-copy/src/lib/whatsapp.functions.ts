import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const OMDAA = "https://omdaa.com/api/v1";

type Ctx = { supabase: { rpc: (fn: "is_tenant_admin" | "current_tenant_id") => PromiseLike<{ data: any; error?: any }>; from: (table: string) => any } };

async function assertOwner(context: Ctx) {
  const { data } = await context.supabase.rpc("is_tenant_admin");
  if (!data) throw new Error("غير مسموح");
}

async function assertPaidSubscription(context: Ctx) {
  const tenant = await context.supabase.rpc("current_tenant_id");
  if (tenant.error || !tenant.data) throw new Error("تعذر تحديد اشتراك النشاط");
  const { data, error } = await context.supabase.from("platform_subscriptions").select("status,ends_at").eq("tenant_id", tenant.data).maybeSingle();
  if (error) throw new Error("تعذر التحقق من اشتراك المنصة");
  if (!data || data.status !== "active" || !data.ends_at || new Date(data.ends_at).getTime() <= Date.now()) throw new Error("ربط واتساب متاح في الاشتراك المدفوع فقط. يرجى الاشتراك أو التجديد.");
}

function creds() {
  const key = process.env["OMDAA_API_KEY"];
  const session = process.env["OMDAA_SESSION_ID"];
  return { key, session };
}

function providerError(status: number, body: unknown): string {
  const msg = body && typeof body === "object" && "message" in body ? String((body as { message: unknown }).message) : "";
  if (status === 401 || status === 403) return "مفتاح Omdaa غير صحيح أو منتهي — حدّثه من الإعدادات";
  if (status === 404) return "جلسة واتساب غير موجودة في Omdaa — تأكد من رقم الجلسة";
  return `تعذر الإرسال عبر Omdaa (${status})${msg ? `: ${msg}` : ""}`;
}

/** Connection status of the Omdaa WhatsApp session (read-only, no message is sent). */
export const whatsappStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertOwner(context as unknown as Ctx);
    await assertPaidSubscription(context as unknown as Ctx);
    const { key, session } = creds();
    const base = { hasKey: !!key, hasSession: !!session, connected: false, state: "", phone: "", name: "", error: "" };
    if (!key || !session) return { ...base, error: "بيانات Omdaa غير مضبوطة" };
    try {
      const res = await fetch(`${OMDAA}/sessions/${encodeURIComponent(session)}/status`, {
        headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      });
      const body = (await res.json().catch(() => null)) as { data?: { connected?: boolean; status?: string; user?: { id?: string; name?: string } } } | null;
      if (!res.ok) return { ...base, error: providerError(res.status, body) };
      const d = body?.data ?? {};
      return {
        ...base,
        connected: !!d.connected,
        state: d.status ?? "",
        phone: (d.user?.id ?? "").split(/[:@]/)[0] ?? "",
        name: d.user?.name ?? "",
        error: d.connected ? "" : "الجلسة غير متصلة — امسح رمز QR من لوحة Omdaa",
      };
    } catch (e) {
      console.error("omdaa status failed", e);
      return { ...base, error: "تعذر الوصول إلى خدمة Omdaa" };
    }
  });

export const sendSchema = z.object({
  to: z.string().min(6).max(30),
  text: z.string().min(1).max(4000),
  kind: z.enum(["payment_request", "booking", "paid", "test", "custom"]),
  customerId: z.string().uuid().nullable().optional(),
  invoiceIds: z.array(z.string().uuid()).max(100).optional(),
});

/** Sends a WhatsApp text through Omdaa, logs it, and records payment requests on the invoices. */
export const sendWhatsapp = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: z.input<typeof sendSchema>) => sendSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { sendOmdaa } = await import("./whatsapp.server");
    return sendOmdaa(data, context, { key: process.env["OMDAA_API_KEY"], session: process.env["OMDAA_SESSION_ID"] });
  });
