import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://net.lite1.workers.dev",
  "http://localhost:3000",
]);

function readConfiguredKey(jsonEnvName: string, legacyEnvName: string): string | null {
  const jsonValue = Deno.env.get(jsonEnvName);
  if (jsonValue !== undefined) {
    try {
      const parsed: unknown = JSON.parse(jsonValue);
      if (parsed && typeof parsed === "object" && "default" in parsed
        && typeof (parsed as { default?: unknown }).default === "string") {
        return (parsed as { default: string }).default || null;
      }
    } catch {
      return null;
    }
    return null;
  }
  return Deno.env.get(legacyEnvName) || null;
}

/** The merchant's WhatsApp number, normalised the same way the app does it (01xxxxxxxxx). */
function normalizeEgyptMobile(raw: string): string {
  let digits = raw.replace(/[^\d]/g, "");
  if (digits.startsWith("0020")) digits = digits.slice(4);
  else if (digits.startsWith("20") && digits.length === 12) digits = digits.slice(2);
  if (digits.startsWith("1") && digits.length === 10) digits = "0" + digits;
  return digits;
}

/** A real Egyptian mobile: 010, 011, 012 or 015 followed by eight digits. */
function isValidEgyptMobile(raw: string): boolean {
  return /^01[0125]\d{8}$/.test(normalizeEgyptMobile(raw));
}

function json(body: unknown, status: number, origin: string) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Vary": "Origin",
    },
  });
}

function getClientIp(req: Request): string | null {
  // Hosted Supabase Functions are reached through Cloudflare. Use only the
  // Cloudflare client-IP header; do not fall back to caller-influenced
  // forwarding headers when the trusted edge header is absent.
  const candidate = req.headers.get("cf-connecting-ip")?.trim();
  if (!candidate || candidate.length > 64 || !/^[0-9a-fA-F:.]+$/.test(candidate)) {
    return null;
  }
  return candidate.toLowerCase();
}

async function fingerprintIp(ip: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(ip));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin") ?? "";
  const corsOrigin = allowedOrigins.has(origin) ? origin : "";
  if (req.method === "OPTIONS") {
    if (!corsOrigin) return new Response(null, { status: 403 });
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": corsOrigin,
        "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Max-Age": "86400",
        "Vary": "Origin",
      },
    });
  }
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405, corsOrigin || "null");
  if (!corsOrigin) return json({ error: "عنوان الموقع غير معتمد." }, 403, "null");

  let body: {
    contactName?: unknown;
    businessName?: unknown;
    email?: unknown;
    phone?: unknown;
    notes?: unknown;
    requestedSection?: unknown;
    turnstileToken?: unknown;
  };
  try {
    // Enforce the limit while streaming so oversized bodies are not buffered or parsed.
    const declaredLength = Number(req.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > 8_192) {
      return json({ error: "حجم الطلب أكبر من المسموح." }, 413, corsOrigin);
    }
    const reader = req.body?.getReader();
    if (!reader) return json({ error: "الطلب غير صحيح." }, 400, corsOrigin);

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > 8_192) {
        await reader.cancel();
        return json({ error: "حجم الطلب أكبر من المسموح." }, 413, corsOrigin);
      }
      chunks.push(value);
    }

    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return json({ error: "الطلب غير صحيح." }, 400, corsOrigin);
    }
    body = parsed as typeof body;
  } catch {
    return json({ error: "الطلب غير صحيح." }, 400, corsOrigin);
  }

  const contactName = typeof body.contactName === "string" ? body.contactName.trim() : "";
  const businessName = typeof body.businessName === "string" ? body.businessName.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const notes = typeof body.notes === "string" ? body.notes.trim() : "";
  const requestedSection = body.requestedSection === "we" || body.requestedSection === "etisalat" ? body.requestedSection : "";
  const turnstileToken = typeof body.turnstileToken === "string" ? body.turnstileToken.trim() : "";
  if (contactName.length < 2 || contactName.length > 120
    || businessName.length < 2 || businessName.length > 160
    || email.length < 5 || email.length > 254
    || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)
    || phone.length > 40 || notes.length > 2000) {
    return json({ error: "راجع البيانات المدخلة وحاول مرة أخرى." }, 400, corsOrigin);
  }
  if (!isValidEgyptMobile(phone)) {
    return json({ error: "اكتب رقم موبايل مصري صحيح، مثل 01012345678." }, 400, corsOrigin);
  }
  if (!requestedSection) {
    return json({ error: "اختار القسم اللي عايز تدخل فيه." }, 400, corsOrigin);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const secretKey = readConfiguredKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !secretKey) {
    return json({ error: "إعدادات الخادم غير مكتملة." }, 500, corsOrigin);
  }

  const ip = getClientIp(req);
  if (!ip) {
    console.error("[Tenant application] client IP missing from trusted gateway headers");
    return json({ error: "تعذر التحقق من مصدر الطلب. حاول مرة أخرى." }, 503, corsOrigin);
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
    return json({ error: "تعذر التحقق من حالة صيانة المنصة. حاول مرة أخرى لاحقًا." }, 503, corsOrigin);
  }
  if (maintenanceRow.enabled === true) {
    return json({ error: "الموقع تحت التحديث. حاول مرة أخرى لاحقًا." }, 503, corsOrigin);
  }

  const turnstileSecret = Deno.env.get("TURNSTILE_SECRET_KEY");
  if (!turnstileSecret) {
    console.error("[Tenant application] Turnstile secret is not configured");
    return json({ error: "خدمة التحقق من الحماية غير جاهزة حاليًا. حاول مرة أخرى لاحقًا." }, 503, corsOrigin);
  }
  if (!turnstileToken || turnstileToken.length > 2_048) {
    return json({ error: "بنراجع اختبار الحماية لسه. ثانية واحدة ونجرب تاني لوحدنا.", code: "turnstile_not_ready" }, 400, corsOrigin);
  }

  // Count the attempt only once the submission is real enough to reach the
  // database: a token that is still being verified must not burn an attempt.
  const fingerprint = await fingerprintIp(ip, secretKey);
  const { data: allowed, error: limitError } = await admin.rpc(
    "consume_tenant_application_rate_limit",
    { p_ip_fingerprint: fingerprint },
  );
  if (limitError) {
    console.error("[Tenant application] rate-limit check failed", limitError.message);
    return json({ error: "تعذر التحقق من عدد المحاولات. حاول مرة أخرى بعد قليل." }, 503, corsOrigin);
  }
  if (allowed !== true) {
    const { data: lockoutSeconds } = await admin.rpc(
      "tenant_application_lockout_seconds",
      { p_ip_fingerprint: fingerprint },
    );
    const minutes = Math.max(1, Math.ceil(Number(lockoutSeconds ?? 0) / 60));
    return json({
      error: `تم إيقاف استقبال الطلبات من اتصالك مؤقتًا بعد عدة محاولات فاشلة. حاول تاني بعد ${minutes} دقيقة.`,
    }, 429, corsOrigin);
  }

  let turnstileResult: { success?: boolean; hostname?: string; action?: string };
  try {
    const verifyBody = new URLSearchParams({
      secret: turnstileSecret,
      response: turnstileToken,
      remoteip: ip,
    });
    const verifyResponse = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: verifyBody,
      signal: AbortSignal.timeout(10_000),
    });
    if (!verifyResponse.ok) throw new Error("Turnstile verification endpoint returned a non-success status");
    turnstileResult = await verifyResponse.json();
  } catch (error) {
    console.error("[Tenant application] Turnstile verification request failed", error instanceof Error ? error.message : "unknown error");
    return json({ error: "تعذر التحقق من اختبار الحماية. حاول مرة أخرى." }, 503, corsOrigin);
  }

  if (turnstileResult.success !== true
    || turnstileResult.hostname !== "net.lite1.workers.dev"
    || turnstileResult.action !== "tenant_application") {
    return json({ error: "فشل التحقق من اختبار الحماية. أعد المحاولة." }, 403, corsOrigin);
  }

  const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
  const pushRegistrationToken = btoa(String.fromCharCode(...tokenBytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  const tokenDigest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(pushRegistrationToken),
  );
  const pushRegistrationTokenHash = Array.from(
    new Uint8Array(tokenDigest),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
  const pushRegistrationTokenExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  const { data: applicationId, error: submitError } = await admin.rpc("submit_tenant_application", {
    p_contact_name: contactName,
    p_business_name: businessName,
    p_email: email,
    p_phone: normalizeEgyptMobile(phone),
    p_notes: notes,
    p_requested_section: requestedSection,
    p_push_registration_token_hash: pushRegistrationTokenHash,
    p_push_registration_token_expires_at: pushRegistrationTokenExpiresAt,
  });
  if (submitError) {
    if (submitError.code === "23505") {
      return json({ error: "يوجد طلب سابق بهذا البريد الإلكتروني." }, 409, corsOrigin);
    }
    if (submitError.code === "22023" || submitError.code === "23514") {
      return json({ error: submitError.message }, 400, corsOrigin);
    }
    console.error("[Tenant application] submission failed", submitError.message);
    return json({ error: "تعذر إرسال الطلب حاليًا. حاول مرة أخرى." }, 500, corsOrigin);
  }
  if (typeof applicationId !== "string") {
    return json({ error: "لم يتم استلام رقم الطلب من الخادم." }, 500, corsOrigin);
  }

  return json({ applicationId, pushRegistrationToken }, 200, corsOrigin);
});
