import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://net-lite-saas.nbebo1151.workers.dev",
  "http://localhost:3000",
]);

function readConfiguredKey(jsonEnvName: string, legacyEnvName: string): string | null {
  const jsonValue = Deno.env.get(jsonEnvName);
  if (jsonValue !== undefined) {
    try {
      const parsed: unknown = JSON.parse(jsonValue);
      if (parsed && typeof parsed === "object" && "default" in parsed &&
        typeof (parsed as { default?: unknown }).default === "string") {
        return (parsed as { default: string }).default;
      }
    } catch { /* malformed configuration is treated as missing */ }
    return null;
  }
  return Deno.env.get(legacyEnvName) ?? null;
}

function corsHeaders(origin: string | null) {
  return {
    ...(origin && allowedOrigins.has(origin) ? { "Access-Control-Allow-Origin": origin } : {}),
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function json(body: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  const respond = (body: unknown, status = 200) => json(body, status, origin);

  if (req.method === "OPTIONS") {
    const allowed = !!origin && allowedOrigins.has(origin);
    return new Response(allowed ? "ok" : "forbidden", {
      status: allowed ? 200 : 403,
      headers: corsHeaders(origin),
    });
  }
  if (req.method !== "POST") return respond({ error: "Method not allowed" }, 405);
  if (!origin || !allowedOrigins.has(origin)) return respond({ error: "عنوان الموقع غير معتمد." }, 403);

  const authorization = req.headers.get("Authorization") ?? "";
  const primaryToken = authorization.replace(/^Bearer\s+/i, "");
  if (!primaryToken) return respond({ error: "يجب تسجيل الدخول بالحساب الحالي أولاً." }, 401);

  let body: { secondaryAccessToken?: string };
  try { body = await req.json(); } catch { return respond({ error: "الطلب غير صحيح." }, 400); }
  const secondaryToken = body.secondaryAccessToken?.trim();
  if (!secondaryToken || secondaryToken.length < 20 || secondaryToken.length > 8192) {
    return respond({ error: "تعذر التحقق من الحساب الثاني." }, 400);
  }

  const url = Deno.env.get("SUPABASE_URL");
  const publishableKey = readConfiguredKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
  const secretKey = readConfiguredKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !publishableKey || !secretKey) return respond({ error: "إعدادات الخادم غير مكتملة." }, 500);

  const primaryClient = createClient(url, publishableKey, {
    global: { headers: { Authorization: `Bearer ${primaryToken}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const [{ data: primaryData, error: primaryError }, { data: secondaryData, error: secondaryError }] =
    await Promise.all([
      primaryClient.auth.getUser(primaryToken),
      admin.auth.getUser(secondaryToken),
    ]);

  if (primaryError || !primaryData.user) return respond({ error: "جلسة الحساب الحالي غير صالحة. سجّل الدخول مرة أخرى." }, 401);
  if (secondaryError || !secondaryData.user || !secondaryData.user.email_confirmed_at) {
    return respond({ error: "لم نتمكن من إثبات ملكية الحساب الثاني. تأكد من كلمة المرور وتأكيد البريد الإلكتروني." }, 401);
  }
  if (primaryData.user.id === secondaryData.user.id) return respond({ error: "هذا هو الحساب الحالي بالفعل." }, 400);

  const [primaryOwner, primaryMembership, secondaryOwner, secondaryMembership] = await Promise.all([
    admin.from("user_roles").select("user_id").eq("user_id", primaryData.user.id).eq("role", "owner").maybeSingle(),
    admin.from("tenant_memberships").select("user_id").eq("user_id", primaryData.user.id).eq("status", "active").maybeSingle(),
    admin.from("user_roles").select("user_id").eq("user_id", secondaryData.user.id).eq("role", "owner").maybeSingle(),
    admin.from("tenant_memberships").select("user_id").eq("user_id", secondaryData.user.id).eq("status", "active").maybeSingle(),
  ]);
  if ([primaryOwner, primaryMembership, secondaryOwner, secondaryMembership].some(result => result.error)) {
    return respond({ error: "تعذر التحقق من صلاحيات الحسابين." }, 500);
  }
  const primaryAllowed = !!primaryOwner.data || !!primaryMembership.data;
  const secondaryAllowed = !!secondaryOwner.data || !!secondaryMembership.data;
  if (!primaryAllowed || !secondaryAllowed) {
    return respond({ error: "يمكن ربط حساب مالك المنصة أو حساب تاجر نشط فقط." }, 403);
  }

  const [a, b] = [primaryData.user.id, secondaryData.user.id].sort();
  const { error: linkError } = await admin.from("platform_account_links").upsert({
    user_a_id: a,
    user_b_id: b,
    created_by: primaryData.user.id,
  }, { onConflict: "user_a_id,user_b_id", ignoreDuplicates: true });

  if (linkError) {
    console.error("Account link insert failed", linkError.message);
    return respond({ error: "تعذر حفظ ربط الحسابين. حاول مرة أخرى." }, 500);
  }

  return respond({
    success: true,
    linkedAccount: {
      userId: secondaryData.user.id,
      email: secondaryData.user.email,
      displayName: secondaryData.user.user_metadata?.full_name ?? secondaryData.user.email,
    },
  });
});
