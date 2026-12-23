// Test mode only. This endpoint exists so the card flow can be seen end to end before a
// live Paymob account exists.
//
// Hard lock: it refuses to run at all once live Paymob keys are configured, and it only
// touches a payment row that was itself created in test mode by paymob-checkout. With
// live keys present there is no path through this function, so a leftover test setting
// cannot hand anyone a free subscription.
import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set(["https://net.lite1.workers.dev", "http://localhost:3000"]);

function corsHeaders(origin: string) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function json(body: unknown, status: number, origin: string) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders(origin) },
  });
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") ?? "";
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, origin);

  const secret = Deno.env.get("PAYMOB_SECRET_KEY")?.trim() ?? "";
  const publicKey = Deno.env.get("PAYMOB_PUBLIC_KEY")?.trim() ?? "";
  const integrationId = Deno.env.get("PAYMOB_INTEGRATION_ID_CARD")?.trim() ?? "";
  if (secret && publicKey && integrationId) return json({ error: "live_mode_simulation_refused" }, 409, origin);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !anonKey || !serviceKey) return json({ error: "server_not_configured" }, 500, origin);

  const auth = req.headers.get("authorization") ?? "";
  const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7) : "";
  if (!token) return json({ error: "not_signed_in" }, 401, origin);

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser(token);
  if (userError || !userData.user) return json({ error: "not_signed_in" }, 401, origin);

  const body = await req.json().catch(() => null) as { paymentId?: string } | null;
  const paymentId = String(body?.paymentId ?? "");
  if (!paymentId) return json({ error: "bad_request" }, 400, origin);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const { data: payment, error: paymentError } = await admin
    .from("platform_card_payments").select("id, status, mode, requested_by").eq("id", paymentId).maybeSingle();
  if (paymentError) return json({ error: "lookup_failed" }, 500, origin);
  if (!payment) return json({ error: "unknown_payment" }, 404, origin);
  if (payment.requested_by !== userData.user.id) return json({ error: "not_your_payment" }, 403, origin);
  if (payment.mode !== "test") return json({ error: "not_a_test_payment" }, 409, origin);
  if (payment.status !== "pending") return json({ error: "payment_not_pending", status: payment.status }, 409, origin);

  const { error: markError } = await admin.from("platform_card_payments")
    .update({
      status: "paid",
      paid_at: new Date().toISOString(),
      raw_callback: { simulated: true, at: new Date().toISOString() },
      updated_at: new Date().toISOString(),
    })
    .eq("id", payment.id).eq("status", "pending").eq("mode", "test");
  if (markError) return json({ error: "could_not_mark_paid" }, 500, origin);

  const { data: applied, error: applyError } = await admin.rpc("apply_card_payment", { p_payment_id: payment.id });
  if (applyError) return json({ error: "could_not_apply", detail: applyError.message }, 500, origin);
  return json({ ok: true, simulated: true, applied }, 200, origin);
});
