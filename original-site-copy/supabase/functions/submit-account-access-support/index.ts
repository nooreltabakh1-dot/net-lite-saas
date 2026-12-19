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
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`account-access-support:${ip}`));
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

  let body: { name?: unknown; email?: unknown; message?: unknown };
  try {
    const declaredLength = Number(req.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > 16_384) {
      return json({ error: "حجم الرسالة أكبر من المسموح." }, 413, corsOrigin);
    }
    // Enforce the body cap while streaming; do not buffer an unbounded
    // chunked request before discovering that it exceeds the limit.
    const reader = req.body?.getReader();
    if (!reader) return json({ error: "الطلب غير صحيح." }, 400, corsOrigin);
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > 16_384) {
        await reader.cancel();
        return json({ error: "حجم الرسالة أكبر من المسموح." }, 413, corsOrigin);
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const raw = new TextDecoder().decode(bytes);
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return json({ error: "الطلب غير صحيح." }, 400, corsOrigin);
    }
    body = parsed as typeof body;
  } catch {
    return json({ error: "الطلب غير صحيح." }, 400, corsOrigin);
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (name.length < 2 || name.length > 100
    || email.length < 5 || email.length > 254
    || !/^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(email)
    || message.length < 5 || message.length > 3_000) {
    return json({ error: "راجع الاسم والبريد الإلكتروني والرسالة." }, 400, corsOrigin);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const secretKey = readConfiguredKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !secretKey) {
    return json({ error: "إعدادات الخادم غير مكتملة." }, 500, corsOrigin);
  }

  const ip = getClientIp(req);
  if (!ip) {
    console.error("[Account support] client IP missing from trusted gateway headers");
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
    "consume_account_access_support_ip_rate_limit",
    { p_ip_fingerprint: fingerprint },
  );
  if (limitError) {
    console.error("[Account support] rate-limit check failed", limitError.message);
    return json({ error: "تعذر التحقق من عدد محاولات الدعم. حاول لاحقًا." }, 503, corsOrigin);
  }
  if (allowed !== true) {
    return json({ error: "تم تجاوز 4 رسائل دعم من نفس الاتصال خلال ساعة. حاول لاحقًا." }, 429, corsOrigin);
  }

  const { data, error } = await admin.rpc("submit_account_access_support", {
    p_name: name,
    p_email: email,
    p_message: message,
    p_account_status: "deleted",
  });
  if (error) {
    if (error.message.includes("تجاوز الحد الإجمالي") || error.message.includes("عدة رسائل من هذا البريد")) {
      return json({ error: error.message }, 429, corsOrigin);
    }
    if (error.code === "22023" || error.code === "23514") {
      return json({ error: error.message }, 400, corsOrigin);
    }
    console.error("[Account support] submission failed", error.message);
    return json({ error: "تعذر إرسال الرسالة حاليًا. حاول مرة أخرى." }, 500, corsOrigin);
  }
  if (typeof data !== "string") {
    return json({ error: "لم يتم تأكيد استلام الرسالة من الخادم." }, 500, corsOrigin);
  }

  return json({ messageId: data }, 200, corsOrigin);
});
