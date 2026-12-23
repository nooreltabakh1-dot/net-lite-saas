// Paymob's transaction callback. This is the only thing that can mark a live payment paid.
//
// The redirect back to the site proves nothing, so the subscription is applied here and
// only after the HMAC over the callback's fields verifies against the live HMAC secret.
import { createClient } from "npm:@supabase/supabase-js@2";

const HMAC_FIELDS = [
  "amount_cents", "created_at", "currency", "error_occured", "has_parent_transaction",
  "id", "integration_id", "is_3d_secure", "is_auth", "is_capture", "is_refunded",
  "is_standalone_payment", "is_voided", "order.id", "owner", "pending",
  "source_data.pan", "source_data.sub_type", "source_data.type", "success",
] as const;

function readField(obj: Record<string, unknown>, path: string): string {
  const value = path.split(".").reduce<unknown>((acc, key) => {
    if (acc && typeof acc === "object") return (acc as Record<string, unknown>)[key];
    return undefined;
  }, obj);
  if (value === null || value === undefined) return "";
  return String(value);
}

async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const hmacSecret = Deno.env.get("PAYMOB_HMAC_SECRET")?.trim() ?? "";
  const liveSecret = Deno.env.get("PAYMOB_SECRET_KEY")?.trim() ?? "";
  // Without a live account there is nothing to verify against, so nothing is applied.
  if (!supabaseUrl || !serviceKey || !hmacSecret || !liveSecret) return json({ error: "not_live" }, 503);

  const received = new URL(req.url).searchParams.get("hmac") ?? "";
  if (!received) return json({ error: "missing_hmac" }, 401);

  const body = await req.json().catch(() => null) as { obj?: Record<string, unknown> } | null;
  const obj = body?.obj;
  if (!obj) return json({ error: "bad_body" }, 400);

  const payload = HMAC_FIELDS.map((field) => readField(obj, field)).join("");
  const computed = await hmacHex(hmacSecret, payload);
  if (!timingSafeEqual(computed, received.toLowerCase())) return json({ error: "bad_hmac" }, 401);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const order = obj.order as Record<string, unknown> | undefined;
  const specialReference = String(order?.merchant_order_id ?? "");
  const orderId = Number(order?.id ?? 0) || null;

  let paymentQuery = admin.from("platform_card_payments").select("id, status, mode").limit(1);
  paymentQuery = specialReference
    ? paymentQuery.eq("id", specialReference)
    : paymentQuery.eq("paymob_order_id", orderId ?? 0);
  const { data: rows, error: lookupError } = await paymentQuery;
  if (lookupError) return json({ error: "lookup_failed" }, 500);
  const payment = rows?.[0];
  if (!payment) return json({ error: "unknown_payment" }, 404);

  const success = obj.success === true || obj.success === "true";
  if (!success) {
    await admin.from("platform_card_payments")
      .update({
        status: "failed",
        failure_reason: String(obj.data_message ?? "declined").slice(0, 200),
        paymob_transaction_id: Number(obj.id ?? 0) || null,
        raw_callback: obj,
        updated_at: new Date().toISOString(),
      })
      .eq("id", payment.id).eq("status", "pending");
    return json({ ok: true, applied: false }, 200);
  }

  const { error: markError } = await admin.from("platform_card_payments")
    .update({
      status: "paid",
      paid_at: new Date().toISOString(),
      paymob_transaction_id: Number(obj.id ?? 0) || null,
      paymob_order_id: orderId,
      raw_callback: obj,
      updated_at: new Date().toISOString(),
    })
    .eq("id", payment.id).eq("status", "pending");
  if (markError) return json({ error: "could_not_mark_paid" }, 500);

  const { data: applied, error: applyError } = await admin.rpc("apply_card_payment", { p_payment_id: payment.id });
  if (applyError) return json({ error: "could_not_apply", detail: applyError.message }, 500);
  return json({ ok: true, applied }, 200);
});
