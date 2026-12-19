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
  // Trust only the Cloudflare gateway header, never caller-supplied forwarding headers.
  const candidate = req.headers.get("cf-connecting-ip")?.trim();
  if (!candidate || candidate.length > 64 || !/^[0-9a-fA-F:.]+$/.test(candidate)) return null;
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
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`password-recovery:${ip}`),
  );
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

  const apiKey = req.headers.get("apikey")?.trim();
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const secretKey = readConfiguredKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  if (!apiKey || !supabaseUrl || !secretKey) {
    return json({ error: "إعدادات الخادم غير مكتملة." }, 500, corsOrigin);
  }

  let body: { email?: unknown; turnstileToken?: unknown };
  try {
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

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const turnstileToken = typeof body.turnstileToken === "string" ? body.turnstileToken.trim() : "";
  if (email.length < 5 || email.length > 254
    || !/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(email)
    || !turnstileToken || turnstileToken.length > 2_048) {
    return json({ error: "راجع البريد الإلكتروني وأكمل اختبار الحماية." }, 400, corsOrigin);
  }

  const ip = getClientIp(req);
  if (!ip) {
    console.error("[Password recovery] trusted client IP header missing");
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

  const fingerprint = await fingerprintIp(ip, secretKey);
  const { data: allowed, error: limitError } = await admin.rpc(
    "consume_password_recovery_ip_rate_limit",
    { p_ip_fingerprint: fingerprint },
  );
  if (limitError) {
    console.error("[Password recovery] rate-limit check failed", limitError.message);
    return json({ error: "تعذر التحقق من عدد المحاولات. حاول مرة أخرى بعد قليل." }, 503, corsOrigin);
  }
  if (allowed !== true) {
    return json({ error: "تم تجاوز الحد المسموح لطلبات استعادة كلمة المرور من نفس الاتصال. حاول بعد 15 دقيقة." }, 429, corsOrigin);
  }

  // Keep Supabase Auth as the sole authority for CAPTCHA, recovery tokens,
  // SMTP delivery, redirect validation and the existing Arabic email template.
  const recoveryUrl = new URL("/auth/v1/recover", supabaseUrl);
  recoveryUrl.searchParams.set("redirect_to", `${origin}/reset-password?flow=recovery`);
  let authResponse: Response;
  try {
    authResponse = await fetch(recoveryUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: apiKey,
      },
      body: JSON.stringify({ email, captcha_token: turnstileToken }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return json({ error: "تعذر الاتصال بخدمة استعادة كلمة المرور. حاول مرة أخرى." }, 503, corsOrigin);
  }

  if (authResponse.status === 429) {
    return json({ error: "تم تجاوز الحد المسموح لطلبات استعادة كلمة المرور. حاول لاحقًا." }, 429, corsOrigin);
  }
  if (!authResponse.ok) {
    // Do not expose Auth response details or whether an email is registered.
    console.error("[Password recovery] Supabase Auth rejected request", authResponse.status);
    return json({ error: "تعذر إرسال طلب الاستعادة. أعد اختبار الحماية وحاول مرة أخرى." }, authResponse.status >= 500 ? 503 : 400, corsOrigin);
  }

  return json({ sent: true }, 200, corsOrigin);
});
