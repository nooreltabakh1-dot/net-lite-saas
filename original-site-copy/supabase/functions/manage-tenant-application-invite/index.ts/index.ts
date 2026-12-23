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
    } catch {
      // Treat malformed server configuration as missing; never crash the handler.
    }
    return null;
  }
  return Deno.env.get(legacyEnvName) ?? null;
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-retry-count, traceparent, tracestate, baggage",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

type InviteAction = "resend" | "copy-link";
type RequestBody = { applicationId?: string; action?: InviteAction };
const INVITE_REDIRECT = "https://net.lite1.workers.dev/reset-password?flow=invite";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "يجب تسجيل الدخول أولاً." }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const publishableKey = readConfiguredKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
  const secretKey = readConfiguredKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !publishableKey || !secretKey) {
    return json({ error: "إعدادات الخادم غير مكتملة." }, 500);
  }

  const userClient = createClient(supabaseUrl, publishableKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: claimsData, error: claimsError } = await userClient.auth.getClaims(token);
  if (claimsError || claimsData?.claims?.aal !== "aal2") {
    return json({ error: "يلزم إكمال التحقق الإضافي بحساب المالك أولًا." }, 403);
  }
  const { data: userData, error: userError } = await userClient.auth.getUser(token);
  if (userError || !userData.user) return json({ error: "جلسة الدخول غير صالحة." }, 401);

  const { data: ownerMfaVerified, error: ownerMfaError } = await userClient.rpc("is_owner");
  if (ownerMfaError || ownerMfaVerified !== true) {
    return json({ error: "يجب التحقق باستخدام تطبيق المصادقة الخاص بمالك المنصة." }, 403);
  }
  const { data: role, error: roleError } = await admin.from("user_roles")
    .select("role").eq("user_id", userData.user.id).eq("role", "owner").maybeSingle();
  if (roleError || !role) return json({ error: "هذه العملية متاحة لمالك المنصة فقط." }, 403);

  let body: RequestBody;
  try {
    const declaredLength = Number(req.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > 4096) return json({ error: "حجم الطلب أكبر من المسموح." }, 413);
    const raw = await req.text();
    if (new TextEncoder().encode(raw).byteLength > 4096) return json({ error: "حجم الطلب أكبر من المسموح." }, 413);
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json({ error: "الطلب غير صحيح." }, 400);
    body = parsed as RequestBody;
  } catch {
    return json({ error: "الطلب غير صحيح." }, 400);
  }
  if (!body.applicationId || !/^[0-9a-f-]{36}$/i.test(body.applicationId) ||
    (body.action !== "resend" && body.action !== "copy-link")) {
    return json({ error: "بيانات الدعوة غير صحيحة." }, 400);
  }

  const { data: application, error: applicationError } = await admin.from("tenant_applications")
    .select("id,contact_name,business_name,email,status")
    .eq("id", body.applicationId)
    .maybeSingle();
  if (applicationError) return json({ error: "تعذر قراءة طلب الانضمام." }, 500);
  if (!application || application.status !== "approved") {
    return json({ error: "الدعوة متاحة للطلبات المقبولة فقط." }, 409);
  }

  const { data: operation, error: operationError } = await admin.from("tenant_application_onboarding")
    .select("state,invited_user_id,tenant_id,membership_id")
    .eq("application_id", application.id)
    .maybeSingle();
  if (operationError) return json({ error: "تعذر التحقق من سجل تجهيز الحساب." }, 500);
  if (!operation || operation.state !== "completed" || !operation.invited_user_id || !operation.tenant_id || !operation.membership_id) {
    return json({ error: "لا يوجد حساب دعوة مكتمل مرتبط بهذا الطلب." }, 409);
  }

  const { data: membership, error: membershipError } = await admin.from("tenant_memberships")
    .select("id")
    .eq("id", operation.membership_id)
    .eq("tenant_id", operation.tenant_id)
    .eq("user_id", operation.invited_user_id)
    .eq("role", "owner")
    .eq("status", "active")
    .maybeSingle();
  if (membershipError) return json({ error: "تعذر التحقق من ارتباط الحساب بمساحة النشاط." }, 500);
  if (!membership) return json({ error: "ارتباط الحساب غير مطابق لطلب الانضمام." }, 409);

  const { data: invitedUserResult, error: invitedUserError } = await admin.auth.admin.getUserById(operation.invited_user_id);
  const invitedUser = invitedUserResult?.user;
  if (invitedUserError || !invitedUser) return json({ error: "تعذر العثور على حساب الدعوة المرتبط بالطلب." }, 409);
  if ((invitedUser.email ?? "").trim().toLowerCase() !== application.email.trim().toLowerCase() ||
    invitedUser.user_metadata?.tenant_application_id !== application.id) {
    return json({ error: "بيانات الحساب لا تطابق طلب الانضمام." }, 409);
  }
  if (invitedUser.email_confirmed_at) {
    return json({ error: "تم تفعيل هذا الحساب بالفعل؛ لا يحتاج إلى دعوة جديدة." }, 409);
  }

  if (body.action === "resend") {
    const { data: inviteAllowed, error: inviteLimitError } = await admin.rpc(
      "consume_owner_email_invite_rate_limit",
      { p_owner_id: userData.user.id },
    );
    if (inviteLimitError) {
      console.error("Owner invitation rate-limit check failed", inviteLimitError.message);
      return json({ error: "تعذر التحقق من حد إرسال الدعوات. حاول مرة أخرى." }, 503);
    }
    if (inviteAllowed !== true) return json({ error: "تم الوصول إلى الحد المسموح لدعوات البريد: 5 دعوات في الساعة." }, 429);

    const { error: inviteError } = await admin.auth.admin.inviteUserByEmail(application.email, {
      data: {
        contact_name: application.contact_name,
        business_name: application.business_name,
        tenant_application_id: application.id,
      },
      redirectTo: INVITE_REDIRECT,
    });
    if (inviteError) {
      console.error("Failed to resend merchant invite", inviteError.code ?? "unknown");
      return json({ error: "تعذر إعادة إرسال الدعوة. حاول مرة أخرى أو انسخ رابط الدعوة." }, 502);
    }
    return json({ success: true, message: "تم إرسال الدعوة مرة أخرى." });
  }

  const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
    type: "invite",
    email: application.email,
    options: {
      data: {
        contact_name: application.contact_name,
        business_name: application.business_name,
        tenant_application_id: application.id,
      },
      redirectTo: INVITE_REDIRECT,
    },
  });
  if (linkError || !linkData?.properties?.action_link) {
    console.error("Failed to generate merchant invite link", linkError?.code ?? "unknown");
    return json({ error: "تعذر إنشاء رابط الدعوة. حاول إعادة إرسال الدعوة." }, 502);
  }
  return json({ success: true, actionLink: linkData.properties.action_link });
});
