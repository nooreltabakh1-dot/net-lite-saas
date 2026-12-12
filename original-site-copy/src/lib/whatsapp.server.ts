import type { z } from "zod";
import type { sendSchema } from "./whatsapp.functions";
import { bookingSendBlocked, normalizeEgyptPhone } from "./rules";
import { assertAssistantOwner, type OwnerContext } from "./assistant/auth.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getTenantPremiumAccess } from "@/lib/platform-trial.server";
const OMDAA = "https://omdaa.com/api/v1";
export async function getTenantWhatsappCredentials(context: OwnerContext): Promise<{ key: string | undefined; session: string | undefined }> {
  await assertAssistantOwner(context);
  const tenant = await context.supabase.rpc("current_tenant_id");
  if (tenant.error || !tenant.data) throw new Error("تعذر تحديد النشاط الحالي");
  const { data, error } = await supabaseAdmin.from("tenant_whatsapp_sessions")
    .select("omdaa_session_id,connection_status")
    .eq("tenant_id", tenant.data)
    .maybeSingle();
  if (error) throw new Error("تعذر قراءة جلسة واتساب الخاصة بالنشاط");
  if (!data?.omdaa_session_id || data.connection_status !== "connected") {
    throw new Error("اربط رقم واتساب الخاص بنشاطك من الإعدادات أولًا");
  }
  const key = process.env["OMDAA_API_KEY"];
  if (!key) throw new Error("مفتاح Omdaa غير مضبوط على الخادم");
  return { key, session: data.omdaa_session_id };
}
function providerError(status: number, body: unknown): string {
  const msg = body && typeof body === "object" && "message" in body ? String((body as { message: unknown }).message) : "";
  if (status === 401 || status === 403) return "مفتاح Omdaa غير صحيح أو منتهي — حدّثه من الإعدادات";
  if (status === 404) return "جلسة واتساب غير موجودة في Omdaa — تأكد من رقم الجلسة";
  return `تعذر الإرسال عبر Omdaa (${status})${msg ? `: ${msg}` : ""}`;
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
    let providerId: string | null = null;
    let logId: string | null = null;
    const logBase = {
      to_number: to || data.to,
      body: data.text,
      kind: data.kind,
      customer_id: data.customerId ?? null,
      invoice_ids: data.invoiceIds ?? [],
    };
    const saveLog = async (status: string) => {
      const values = { status, error: error || null, provider_message_id: providerId };
      const result = logId
        ? await sb.from("whatsapp_messages").update(values).eq("id", logId)
        : await sb.from("whatsapp_messages").insert({ ...logBase, ...values });
      if (result.error) console.error("whatsapp message log failed", result.error.message);
    };

    if (!key || !session) error = "بيانات Omdaa غير مضبوطة";
    else if (to.length < 10) error = "رقم واتساب غير صحيح";

    let bookingFingerprint = "";
    if (!error && isBooking) {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data.text));
      bookingFingerprint = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");

      // Keep a single compact marker per customer so trimming the message log to
      // five entries does not weaken long-term duplicate-booking protection.
      const savedBooking = await (sb as any).from("whatsapp_booking_dedup")
        .select("body_hash")
        .eq("tenant_id", tenant.data)
        .eq("customer_id", data.customerId)
        .maybeSingle();
      if (savedBooking.error) error = "تعذر التحقق من سجل الحجز السابق";
      else if (savedBooking.data?.body_hash === bookingFingerprint) {
        return { ok: true, error: "", duplicate: true };
      }
    }

    // Claim an unchanged booking before sending. A sent or fresh in-flight claim blocks
    // duplicates; failed and stale claims are deliberately eligible for manual retry.
    if (!error && isBooking) {
      const previous = await sb
        .from("whatsapp_messages")
        .select("id,status,error,created_at")
        .eq("customer_id", data.customerId ?? "")
        .eq("kind", "booking")
        .eq("body", data.text)
        .order("created_at", { ascending: false })
        .limit(20);
      if (previous.error) error = "تعذر التحقق من حالة رسالة الحجز السابقة";
      else if (bookingSendBlocked(previous.data ?? [])) return { ok: true, error: "", duplicate: true };
      else {
        const claim = await sb.from("whatsapp_messages").insert({ ...logBase, status: "failed", error: "BOOKING_SENDING" }).select("id").single();
        if (claim.error) error = "تعذر تسجيل محاولة إرسال رسالة الحجز";
        else {
          logId = claim.data.id;
          const claims = await sb
            .from("whatsapp_messages")
            .select("id,status,error,created_at")
            .eq("customer_id", data.customerId ?? "")
            .eq("kind", "booking")
            .eq("body", data.text)
            .order("created_at", { ascending: true })
            .limit(20);
          if (claims.error) error = "تعذر تأكيد حالة إرسال رسالة الحجز";
          else if (bookingSendBlocked(claims.data ?? [], logId)) {
            await sb.from("whatsapp_messages").update({ status: "failed", error: "BOOKING_DUPLICATE" }).eq("id", logId);
            return { ok: true, error: "", duplicate: true };
          }
        }
      }
    }

    if (!error) {
      try {
        const res = await fetch(`${OMDAA}/messages/send-text`, {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ sessionId: session, to, text: data.text, message: data.text }),
        });
        const body = (await res.json().catch(() => null)) as { success?: boolean; message?: string; data?: Record<string, unknown> } | null;
        if (!res.ok || body?.success === false) {
          error = providerError(res.status, body);
          console.error("omdaa send failed", res.status, body?.message);
        } else {
          ok = true;
          const d = (body?.data ?? {}) as { messageId?: string; id?: string; key?: { id?: string } };
          providerId = d.messageId ?? d.key?.id ?? d.id ?? null;
        }
      } catch (e) {
        console.error("omdaa send threw", e);
        uncertain = true;
        error = "تعذر الوصول إلى خدمة Omdaa";
      }
    }

    await saveLog(ok ? "sent" : "failed");
    if (ok && isBooking && bookingFingerprint) {
      const marker = await (sb as any).from("whatsapp_booking_dedup").upsert({
        tenant_id: tenant.data,
        customer_id: data.customerId,
        body_hash: bookingFingerprint,
        sent_at: now,
      }, { onConflict: "tenant_id,customer_id" });
      if (marker.error) console.error("WhatsApp booking duplicate marker failed", marker.error.message);
    }
    if (!ok && /Omdaa|بيانات Omdaa|جلسة واتساب|الوصول إلى خدمة Omdaa/.test(error)) {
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
    await sb
      .from("tenant_settings")
      .update(ok ? { whatsapp_last_attempt_at: now, whatsapp_last_success_at: now } : { whatsapp_last_attempt_at: now });
    if (ok && data.kind === "payment_request" && data.invoiceIds?.length) {
      await sb.from("invoices").update({ payment_request_sent_at: now }).in("id", data.invoiceIds);
    }
    return { ok, error, duplicate: false, uncertain };
}
