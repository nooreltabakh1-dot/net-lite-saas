import { createClient } from "npm:@supabase/supabase-js@2";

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

function corsHeaders() {
  // This endpoint authenticates both accounts explicitly with Supabase Auth.
  // CORS is only a browser transport policy, not an authorization boundary.
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(), "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  const respond = (body: unknown, status = 200) => json(body, status);

  // CORS preflight is unauthenticated by design. The POST below verifies
  // both user tokens explicitly with Supabase Auth before linking.
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  if (req.method !== "POST") return respond({ error: "Method not allowed" }, 405);

  const authorization = req.headers.get("Authorization") ?? "";
  const primaryToken = authorization.replace(/^Bearer\s+/i, "");
  if (!primaryToken) return respond({ error: "يجب تسجيل الدخول بالحساب الحالي أولاً." }, 401);

  let body: { secondaryAccessToken?: string };
  try {
    const declaredLength = Number(req.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > 12_288) {
      return respond({ error: "حجم الطلب أكبر من المسموح." }, 413);
    }
    const reader = req.body?.getReader();
    if (!reader) return respond({ error: "الطلب غير صحيح." }, 400);
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > 12_288) {
        await reader.cancel();
        return respond({ error: "حجم الطلب أكبر من المسموح." }, 413);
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
      return respond({ error: "الطلب غير صحيح." }, 400);
    }
    body = parsed as typeof body;
  } catch {
    return respond({ error: "الطلب غير صحيح." }, 400);
  }
  const secondaryToken = typeof body.secondaryAccessToken === "string"
    ? body.secondaryAccessToken.trim()
    : "";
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
  const secondaryClient = createClient(url, publishableKey, {
    global: { headers: { Authorization: `Bearer ${secondaryToken}` } },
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

  const [primaryMaintenance, secondaryMaintenance] = await Promise.all([
    primaryClient.rpc("is_platform_maintenance_allowed"),
    secondaryClient.rpc("is_platform_maintenance_allowed"),
  ]);
  for (const result of [primaryMaintenance, secondaryMaintenance]) {
    if (result.error) {
      const missingRpc = result.error.code === "PGRST202" || result.error.code === "42883";
      if (!missingRpc) return respond({ error: "تعذر التحقق من حالة صيانة المنصة." }, 503);
    } else if (result.data !== true) {
      return respond({ error: "الموقع تحت التحديث. لا يمكن ربط الحسابات حاليًا." }, 503);
    }
  }

  const [primaryOwner, primaryMembership, secondaryOwner, secondaryMembership] = await Promise.all([
    admin.from("user_roles").select("user_id").eq("user_id", primaryData.user.id).eq("role", "owner").maybeSingle(),
    admin.from("tenant_memberships").select("user_id").eq("user_id", primaryData.user.id).eq("status", "active").limit(1).maybeSingle(),
    admin.from("user_roles").select("user_id").eq("user_id", secondaryData.user.id).eq("role", "owner").maybeSingle(),
    admin.from("tenant_memberships").select("user_id").eq("user_id", secondaryData.user.id).eq("status", "active").limit(1).maybeSingle(),
  ]);
  if ([primaryOwner, primaryMembership, secondaryOwner, secondaryMembership].some(result => result.error)) {
    return respond({ error: "تعذر التحقق من صلاحيات الحسابين." }, 500);
  }
  if (primaryOwner.data) {
    const { data: claims, error: claimsError } = await primaryClient.auth.getClaims(primaryToken);
    if (claimsError || claims?.claims?.aal !== "aal2") {
      return respond({ error: "يجب إكمال التحقق الإضافي بحساب مالك المنصة أولًا." }, 403);
    }
    const { data: ownerMfaVerified, error: ownerMfaError } = await primaryClient.rpc("is_owner");
    if (ownerMfaError || ownerMfaVerified !== true) {
      return respond({ error: "يجب التحقق باستخدام تطبيق المصادقة الخاص بمالك المنصة." }, 403);
    }
  }
  if (secondaryOwner.data) {
    const { data: claims, error: claimsError } = await secondaryClient.auth.getClaims(secondaryToken);
    if (claimsError || claims?.claims?.aal !== "aal2") {
      return respond({ error: "يجب إكمال التحقق الإضافي بحساب المالك في الحساب الثاني أولًا." }, 403);
    }
    const { data: ownerMfaVerified, error: ownerMfaError } = await secondaryClient.rpc("is_owner");
    if (ownerMfaError || ownerMfaVerified !== true) {
      return respond({ error: "يجب التحقق باستخدام تطبيق المصادقة الخاص بمالك المنصة في الحساب الثاني." }, 403);
    }
  }

  const primaryAllowed = !!primaryOwner.data || !!primaryMembership.data;
  const secondaryAllowed = !!secondaryOwner.data || !!secondaryMembership.data;
  if (!primaryAllowed || !secondaryAllowed) {
    return respond({ error: "يمكن ربط حساب مالك المنصة أو حساب تاجر نشط فقط." }, 403);
  }

  const [primaryFeature, secondaryFeature] = await Promise.all([
    admin.rpc("user_can_use_linked_accounts", { p_user_id: primaryData.user.id }),
    admin.rpc("user_can_use_linked_accounts", { p_user_id: secondaryData.user.id }),
  ]);
  if (primaryFeature.error || secondaryFeature.error) {
    return respond({ error: "تعذر التحقق من أهلية ميزة ربط الحسابات." }, 500);
  }
  if (primaryFeature.data !== true || secondaryFeature.data !== true) {
    return respond({ error: "ميزة ربط الحسابات متاحة خلال التجربة المجانية لأول 3 أيام أو مع الخطة المدفوعة لكل حساب." }, 403);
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
