import { createClient } from "npm:@supabase/supabase-js@2";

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
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-retry-count, traceparent, tracestate, baggage",
      "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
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
    registrationToken?: unknown;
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
  const registrationToken = body.registrationToken;
  const subscription = body.subscription;
  if (typeof applicationId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(applicationId)) {
    return response({ error: "Invalid application ID" }, 400, origin);
  }
  if (typeof registrationToken !== "string" || !/^[A-Za-z0-9_-]{40,60}$/.test(registrationToken)) {
    return response({ error: "Application registration authorization is invalid" }, 403, origin);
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
  const { data: maintenanceStatus, error: maintenanceStatusError } =
    await admin.rpc("get_platform_maintenance_status");
  const maintenanceRow = Array.isArray(maintenanceStatus)
    ? maintenanceStatus[0]
    : maintenanceStatus;
  if (maintenanceStatusError || !maintenanceRow) {
    console.error("[Maintenance] status check failed", maintenanceStatusError?.message ?? "empty status");
    return response({ error: "تعذر التحقق من حالة صيانة المنصة. حاول مرة أخرى لاحقًا." }, 503, origin);
  }
  if (maintenanceRow.enabled === true) {
    return response({ error: "الموقع تحت التحديث. حاول مرة أخرى لاحقًا." }, 503, origin);
  }

  const tokenDigest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(registrationToken),
  );
  const registrationTokenHash = Array.from(
    new Uint8Array(tokenDigest),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
  const { data: application, error: applicationError } = await admin
    .from("tenant_applications")
    .select("id,status,push_registration_token_hash,push_registration_token_expires_at")
    .eq("id", applicationId)
    .maybeSingle();
  if (applicationError) return response({ error: "Could not verify application" }, 500, origin);
  if (!application || application.status !== "pending"
    || application.push_registration_token_hash !== registrationTokenHash
    || !application.push_registration_token_expires_at
    || Date.parse(application.push_registration_token_expires_at) <= Date.now()) {
    return response({ error: "Application registration authorization is invalid or expired" }, 403, origin);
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
