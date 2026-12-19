import type { z } from "zod";
import type { sendSchema } from "./whatsapp.functions";
import { normalizeEgyptPhone } from "./rules";
import { assertAssistantOwner, type OwnerContext } from "./assistant/auth.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getTenantPremiumAccess } from "@/lib/platform-trial.server";
const OMDAA = "https://omdaa.com/api/v1";
export async function getTenantWhatsappCredentials(context: OwnerContext): Promise<{ key: string | undefined; session: string | undefined }> {
  await assertAssistantOwner(context);
  const tenant = await context.supabase.rpc("current_tenant_id");
  if (tenant.error || !tenant.data) throw new Error("تعذر تحديد النشاط الحالي");
  const { data: assignment, error: assignmentError } = await supabaseAdmin
    .from("tenant_whatsapp_connection_assignments")
    .select("connection_id")
    .eq("tenant_id", tenant.data)
    .eq("account_owner_id", context.userId)
    .maybeSingle();
  if (assignmentError) throw new Error("تعذر قراءة تخصيص واتساب للقسم");
  if (!assignment) throw new Error("اربط رقم واتساب الخاص بنشاطك من الإعدادات أولًا");
  const { data, error } = await supabaseAdmin.from("account_whatsapp_connections")
    .select("omdaa_session_id,connection_status")
    .eq("id", assignment.connection_id)
    .eq("owner_id", context.userId)
    .maybeSingle();
  if (error) throw new Error("تعذر قراءة جلسة واتساب الخاصة بالحساب");
  if (!data?.omdaa_session_id || data.connection_status !== "connected") {
    throw new Error("اربط رقم واتساب الخاص بنشاطك من الإعدادات أولًا");
  }
  const key = process.env["OMDAA_API_KEY"];
  if (!key) throw new Error("خدمة واتساب غير متاحة حاليًا من خلال نت لايت. تواصل مع الدعم.");
  return { key, session: data.omdaa_session_id };
}
function providerError(status: number, body: unknown): string {
  const msg = body && typeof body === "object" && "message" in body ? String((body as { message: unknown }).message) : "";
  if (status === 401 || status === 403) return "تعذر إكمال طلب واتساب من خلال نت لايت. حاول مرة أخرى أو تواصل مع الدعم.";
  if (status === 404) return "تعذر العثور على اتصال واتساب الخاص بنشاطك. أعد ربط واتساب من خلال نت لايت.";
  return "تعذر إرسال الرسالة من خلال نت لايت. حاول مرة أخرى أو تواصل مع الدعم.";
}
export async function sendOmdaa(data: z.infer<typeof sendSchema>, context: OwnerContext, credentials: {key: string | undefined; session: string | undefined}) {

    await assertAssistantOwner(context);
    const sb = context.supabase;
    const tenant = await sb.rpc("current_tenant_id");
    if (tenant.error || !tenant.data) throw new Error("تعذر تحديد اشتراك النشاط");
    const access = await getTenantPremiumAccess(sb as any, tenant.data);
    if (!access.allowed) throw new Error("انتهت التجربة المجانية. إرسال واتساب والمزايا المتقدمة متاحة بالاشتراك المدفوع.");
    const { key, session } = credentials;
    const to = normalizeEgyptPhone(data.to);
    const now = new Date().toISOString();
    const isBooking = data.kind === "booking" && !!data.customerId;
    let ok = false;
    let uncertain = false;
    let error = "";
    let bookingClaimed = false;
    let bookingBodyHash = "";

    if (!key || !session) error = "خدمة واتساب غير متاحة حاليًا من خلال نت لايت. تواصل مع الدعم.";
    else if (to.length < 10) error = "رقم واتساب غير صحيح";

    // Keep only a non-reversible content fingerprint for booking duplicate prevention.
    // No message body, recipient number, provider ID, or delivery history is stored.
    if (!error && isBooking) {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data.text));
      bookingBodyHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      const claim = await sb.rpc("claim_whatsapp_booking_send", {
        p_customer_id: data.customerId!,
        p_body_hash: bookingBodyHash,
      });
      if (claim.error) error = "تعذر التحقق من عدم تكرار رسالة الحجز";
      else if (!claim.data) return { ok: true, error: "", duplicate: true };
      else bookingClaimed = true;
    }

    if (!error) {
      try {
        const res = await fetch(`${OMDAA}/messages/send-text`, {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ sessionId: session, to, message: data.text }),
        });
        const body = (await res.json().catch(() => null)) as { success?: boolean; message?: string; data?: Record<string, unknown> } | null;
        if (!res.ok || body?.success === false) {
          error = providerError(res.status, body);
          console.error("omdaa send failed", res.status, body?.message);
        } else {
          ok = true;

        }
      } catch (e) {
        console.error("omdaa send threw", e);
        uncertain = true;
        error = "تعذر الوصول إلى خدمة واتساب من خلال نت لايت. حاول مرة أخرى.";
      }
    }

    if (bookingClaimed) {
      if (ok || uncertain) {
        const { error: claimUpdateError } = await sb.from("whatsapp_booking_send_claims")
          .update({ state: ok ? "sent" : "uncertain" })
          .eq("customer_id", data.customerId!)
          .eq("body_hash", bookingBodyHash);
        if (claimUpdateError) console.error("WhatsApp booking dedupe state update failed", claimUpdateError.message);
      } else {
        const { error: claimDeleteError } = await sb.from("whatsapp_booking_send_claims")
          .delete()
          .eq("customer_id", data.customerId!)
          .eq("body_hash", bookingBodyHash);
        if (claimDeleteError) console.error("WhatsApp booking dedupe claim cleanup failed", claimDeleteError.message);
      }
    }
    if (!ok && /تعذر إكمال طلب واتساب|تعذر العثور على اتصال واتساب|خدمة واتساب غير متاحة|تعذر الوصول إلى خدمة واتساب/.test(error)) {
      try {
        const { notifyMerchantTenantOwner } = await import("./push.server");
        await notifyMerchantTenantOwner(
          tenant.data,
          "whatsapp_status",
          "تعذر إرسال رسالة واتساب",
          error,
          "/settings",
          "whatsapp-failure:" + tenant.data + ":" + now + ":" + crypto.randomUUID(),
        );
      } catch (notificationError) {
        console.warn("Could not notify merchant about WhatsApp delivery failure", notificationError);
      }
    }
    if (ok && data.kind === "payment_request" && data.invoiceIds?.length) {
      await sb.from("invoices").update({ payment_request_sent_at: now }).in("id", data.invoiceIds);
    }
    return { ok, error, duplicate: false, uncertain };
}
