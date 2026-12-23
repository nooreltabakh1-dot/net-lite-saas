// Creates a card payment for the merchant's own request and returns where to send him.
//
// Nothing about the amount comes from the browser: the plan, the term and the capacity
// are re-read here and the price is computed from the plan row. Test mode is decided by
// the absence of live Paymob keys on this server, never by a parameter from the client.
import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set(["https://net.lite1.workers.dev", "http://localhost:3000"]);
const CURRENCY = "EGP";
const PURPOSES = new Set(["subscribe", "upgrade", "renew", "early_renew", "change"]);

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

// Live only when both keys exist. A half-configured server stays in test mode, which is
// the safe direction: the simulator is what refuses to run when these are present.
function paymobConfig() {
  const secret = Deno.env.get("PAYMOB_SECRET_KEY")?.trim() ?? "";
  const publicKey = Deno.env.get("PAYMOB_PUBLIC_KEY")?.trim() ?? "";
  const integrationId = Deno.env.get("PAYMOB_INTEGRATION_ID_CARD")?.trim() ?? "";
  const base = Deno.env.get("PAYMOB_BASE_URL")?.trim() || "https://accept.paymob.com";
  const checkoutBase = Deno.env.get("PAYMOB_CHECKOUT_BASE_URL")?.trim() || "https://eg.checkout.paymob.com";
  const live = Boolean(secret && publicKey && integrationId);
  return { secret, publicKey, integrationId, base, checkoutBase, live };
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") ?? "";
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, origin);
  if (origin && !allowedOrigins.has(origin)) return json({ error: "origin_not_allowed" }, 403, origin);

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

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_request" }, 400, origin);
  }

  // A probe only reports which mode this server is in, so the screen can label the card
  // path honestly. It creates nothing.
  if (body.probe === true) return json({ mode: paymobConfig().live ? "live" : "test" }, 200, origin);

  const tenantId = String(body.tenantId ?? "");
  const purpose = String(body.purpose ?? "");
  const term = String(body.term ?? "");
  const planId = String(body.planId ?? "");
  const customerLimit = Number(body.customerLimit ?? 0);
  if (!tenantId || !PURPOSES.has(purpose) || (term !== "monthly" && term !== "annual")) {
    return json({ error: "bad_request" }, 400, origin);
  }
  if (!Number.isInteger(customerLimit) || customerLimit < 10) return json({ error: "bad_capacity" }, 400, origin);

  // The tenant row is read with the caller's own token, so row level security proves he
  // belongs to this tenant before anything is written.
  const { data: tenantRow, error: tenantError } = await userClient
    .from("tenants").select("id, name").eq("id", tenantId).maybeSingle();
  if (tenantError) return json({ error: "tenant_lookup_failed" }, 500, origin);
  if (!tenantRow) return json({ error: "not_your_tenant" }, 403, origin);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  const { data: plan, error: planError } = await admin
    .from("platform_plans").select("id, name, customer_limit, monthly_price, annual_paid_months, annual_bonus_months, is_active")
    .eq("id", planId).maybeSingle();
  if (planError) return json({ error: "plan_lookup_failed" }, 500, origin);
  if (!plan || plan.is_active === false) return json({ error: "plan_unavailable" }, 400, origin);

  const capacity = Math.max(Number(plan.customer_limit), customerLimit);
  const rate = Number(plan.customer_limit) > 0 ? Number(plan.monthly_price) / Number(plan.customer_limit) : 0;
  const monthly = Math.round((Number(plan.monthly_price) + Math.max(0, capacity - Number(plan.customer_limit)) * rate) * 100) / 100;
  const months = term === "annual"
    ? Number(plan.annual_paid_months ?? 12) + Number(plan.annual_bonus_months ?? 1)
    : 1;
  const amountCents = Math.round(monthly * months * 100);

  const { secret, publicKey, integrationId, base, checkoutBase, live } = paymobConfig();

  const { data: payment, error: insertError } = await admin.from("platform_card_payments").insert({
    tenant_id: tenantId,
    requested_by: userData.user.id,
    purpose,
    plan_id: plan.id,
    term,
    customer_limit: capacity,
    amount_cents: amountCents,
    currency: CURRENCY,
    mode: live ? "live" : "test",
  }).select("id").single();
  if (insertError) return json({ error: "could_not_start_payment", detail: insertError.message }, 500, origin);

  if (!live) {
    // Test mode: no Paymob call at all. The merchant is sent to the simulator, which is
    // the only thing that can mark this row paid, and it refuses once live keys exist.
    return json({
      mode: "test",
      paymentId: payment.id,
      amountCents,
      planName: plan.name,
      term,
      capacity,
      simulateUrl: `${supabaseUrl}/functions/v1/paymob-simulate`,
    }, 200, origin);
  }

  const intentionResponse = await fetch(`${base}/v1/intention/`, {
    method: "POST",
    headers: { Authorization: `Token ${secret}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      amount: amountCents,
      currency: CURRENCY,
      payment_methods: [Number(integrationId)],
      items: [{ name: plan.name, amount: amountCents, quantity: 1, description: `${plan.name} — ${capacity} عميل` }],
      billing_data: {
        first_name: String(tenantRow.name ?? "Merchant").slice(0, 40),
        last_name: "NetLite",
        email: userData.user.email ?? "merchant@net-lite.app",
        phone_number: String(body.phone ?? "+201000000000"),
        apartment: "NA", floor: "NA", street: "NA", building: "NA",
        shipping_method: "NA", postal_code: "NA", city: "NA", state: "NA", country: "EGY",
      },
      special_reference: payment.id,
      notification_url: `${supabaseUrl}/functions/v1/paymob-webhook`,
      redirection_url: `${allowedOrigins.values().next().value}/subscription?card=return`,
    }),
  });

  const intention = await intentionResponse.json().catch(() => null);
  if (!intentionResponse.ok || !intention?.client_secret) {
    await admin.from("platform_card_payments")
      .update({ status: "failed", failure_reason: `intention_${intentionResponse.status}` })
      .eq("id", payment.id);
    return json({ error: "paymob_rejected", status: intentionResponse.status }, 502, origin);
  }

  await admin.from("platform_card_payments")
    .update({ paymob_intention_id: String(intention.id ?? ""), paymob_order_id: intention.intention_order_id ?? null })
    .eq("id", payment.id);

  return json({
    mode: "live",
    paymentId: payment.id,
    amountCents,
    planName: plan.name,
    term,
    capacity,
    checkoutUrl: `${checkoutBase}/?publicKey=${encodeURIComponent(publicKey)}&clientSecret=${encodeURIComponent(intention.client_secret)}`,
  }, 200, origin);
});
