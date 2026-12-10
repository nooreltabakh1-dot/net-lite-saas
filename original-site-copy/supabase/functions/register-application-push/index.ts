import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://net-lite-saas.nbebo1151.workers.dev",
  "http://localhost:3000",
]);
const allowedPushHosts = new Set([
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
]);

function response(body: unknown, status = 200, origin = "") {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Vary": "Origin",
    },
  });
}

function validEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      && (!url.port || url.port === "443")
      && (allowedPushHosts.has(url.hostname.toLowerCase())
        || url.hostname.toLowerCase().endsWith(".notify.windows.com"));
  } catch {
    return false;
  }
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin") ?? "";
  if (req.method === "OPTIONS") {
    if (!allowedOrigins.has(origin)) return new Response("Forbidden", { status: 403 });
    return new Response("ok", {
      headers: {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Vary": "Origin",
      },
    });
  }
  if (req.method !== "POST") return response({ error: "Method not allowed" }, 405, origin);
  if (!allowedOrigins.has(origin)) return response({ error: "Origin not allowed" }, 403, origin);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const secretKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const legacyService = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  let secretKey = legacyService;
  try {
    if (secretKeys) secretKey = JSON.parse(secretKeys).default;
  } catch {
    return response({ error: "Server configuration is invalid" }, 500, origin);
  }
  if (!supabaseUrl || !secretKey) return response({ error: "Server configuration is incomplete" }, 500, origin);

  let body: {
    applicationId?: unknown;
    subscription?: {
      endpoint?: unknown;
      expirationTime?: unknown;
      keys?: { p256dh?: unknown; auth?: unknown };
    };
  };
  try {
    body = await req.json();
  } catch {
    return response({ error: "Invalid request body" }, 400, origin);
  }

  const applicationId = body.applicationId;
  const subscription = body.subscription;
  if (typeof applicationId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(applicationId)) {
    return response({ error: "Invalid application ID" }, 400, origin);
  }
  if (!subscription || !validEndpoint(subscription.endpoint)
    || typeof subscription.keys?.p256dh !== "string" || subscription.keys.p256dh.length < 40 || subscription.keys.p256dh.length > 200
    || typeof subscription.keys?.auth !== "string" || subscription.keys.auth.length < 16 || subscription.keys.auth.length > 100
    || (subscription.expirationTime !== null && subscription.expirationTime !== undefined
      && (!Number.isSafeInteger(subscription.expirationTime) || Number(subscription.expirationTime) < 0))) {
    return response({ error: "Invalid push subscription" }, 400, origin);
  }

  const admin = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: application, error: applicationError } = await admin
    .from("tenant_applications")
    .select("id,status")
    .eq("id", applicationId)
    .maybeSingle();
  if (applicationError) return response({ error: "Could not verify application" }, 500, origin);
  if (!application || application.status !== "pending") {
    return response({ error: "Application is not awaiting review" }, 404, origin);
  }

  const { error: saveError } = await admin.from("pending_application_push_subscriptions").upsert({
    application_id: applicationId,
    endpoint: subscription.endpoint,
    p256dh: subscription.keys.p256dh,
    auth_secret: subscription.keys.auth,
    expiration_time: subscription.expirationTime ?? null,
    user_agent: (req.headers.get("User-Agent") ?? "").slice(0, 500) || null,
    expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  }, { onConflict: "application_id" });

  if (saveError) {
    console.error("Unable to save pending application push subscription", saveError.message);
    return response({ error: "Could not save notification permission" }, 409, origin);
  }
  return response({ saved: true }, 200, origin);
});
