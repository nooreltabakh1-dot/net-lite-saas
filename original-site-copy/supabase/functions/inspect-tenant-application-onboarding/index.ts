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
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
};

function respond(body: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  const send = (body: unknown, status = 200) => respond(body, status, origin);
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return send({ error: "Method not allowed" }, 405);
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return send({ error: "يجب تسجيل الدخول أولاً." }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const publishableKey = readConfiguredKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
  const secretKey = readConfiguredKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !publishableKey || !secretKey) return send({ error: "إعدادات الخادم غير مكتملة." }, 500);

  const userClient = createClient(supabaseUrl, publishableKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(supabaseUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: claimsData, error: claimsError } = await userClient.auth.getClaims(token);
  if (claimsError || claimsData?.claims?.aal !== "aal2") {
    return send({ error: "يلزم إكمال التحقق الإضافي بحساب المالك أولًا." }, 403);
  }
  const { data: auth, error: authError } = await userClient.auth.getUser(token);
  if (authError || !auth.user) return send({ error: "جلسة الدخول غير صالحة." }, 401);

  const { data: ownerMfaVerified, error: ownerMfaError } = await userClient.rpc("is_owner");
  if (ownerMfaError || ownerMfaVerified !== true) {
    return send({ error: "يجب التحقق باستخدام تطبيق المصادقة الخاص بمالك المنصة." }, 403);
  }

  const { data: owner, error: ownerError } = await admin.from("user_roles")
    .select("role").eq("user_id", auth.user.id).eq("role", "owner").maybeSingle();
  if (ownerError) return send({ error: "تعذر التحقق من صلاحيات الحساب." }, 500);
  if (!owner) return send({ error: "هذه العملية متاحة لمالك المنصة فقط." }, 403);

  let body: { applicationId?: string };
  try {
    const declaredLength = Number(req.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > 4096) return send({ error: "حجم الطلب أكبر من المسموح." }, 413);
    const reader = req.body?.getReader();
    if (!reader) return send({ error: "الطلب غير صحيح." }, 400);
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > 4096) {
        await reader.cancel();
        return send({ error: "حجم الطلب أكبر من المسموح." }, 413);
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
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return send({ error: "الطلب غير صحيح." }, 400);
    body = parsed as typeof body;
  } catch {
    return send({ error: "الطلب غير صحيح." }, 400);
  }
  if (!body.applicationId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.applicationId)) {
    return send({ error: "رقم الطلب غير صحيح." }, 400);
  }

  const { data: application, error: applicationError } = await admin.from("tenant_applications")
    .select("id,status,email").eq("id", body.applicationId).maybeSingle();
  if (applicationError) return send({ error: "تعذر قراءة حالة الطلب." }, 500);
  if (!application) return send({ error: "الطلب غير موجود." }, 404);

  const { data: operation, error: operationError } = await admin.from("tenant_application_onboarding")
    .select("tenant_id,invited_user_id,membership_id,step,state,updated_at,last_error")
    .eq("application_id", body.applicationId).maybeSingle();
  if (operationError) return send({ error: "تعذر قراءة سجل تجهيز الطلب. تأكد من تطبيق migration الخاصة بسجل التجهيز على بيئة الاختبار أولًا." }, 500);

  let tenantExists = false;
  let tenantSettingsExists = false;
  let membershipExists = false;
  let invitedUserExists: boolean | null = null;
  if (operation?.tenant_id) {
    const { data, error } = await admin.from("tenants").select("id").eq("id", operation.tenant_id).maybeSingle();
    if (error) return send({ error: "تعذر التحقق من مساحة النشاط." }, 500);
    tenantExists = !!data;
    if (tenantExists) {
      const { data: settings, error: settingsError } = await admin.from("tenant_settings")
        .select("tenant_id").eq("tenant_id", operation.tenant_id).maybeSingle();
      if (settingsError) return send({ error: "تعذر التحقق من إعدادات النشاط." }, 500);
      tenantSettingsExists = !!settings;
    }
  } else {
    // Exact UUID-derived slug, never a fuzzy business-name match.
    const { data, error } = await admin.from("tenants").select("id").eq("slug", `application-${body.applicationId}`).maybeSingle();
    if (error) return send({ error: "تعذر البحث عن مساحة النشاط المرتبطة بالطلب." }, 500);
    tenantExists = !!data;
    if (data) {
      const { data: settings, error: settingsError } = await admin.from("tenant_settings")
        .select("tenant_id").eq("tenant_id", data.id).maybeSingle();
      if (settingsError) return send({ error: "تعذر التحقق من إعدادات النشاط." }, 500);
      tenantSettingsExists = !!settings;
    }
  }

  let matchedInviteUserId: string | null = operation?.invited_user_id ?? null;
  let invitationMetadataMatchCount = 0;
  let invitationScanComplete = false;
  let invitationEmailMatchFound = false;
  let invitationEmailMatchCount = 0;
  if (operation?.invited_user_id) {
    const { data, error } = await admin.auth.admin.getUserById(operation.invited_user_id);
    if (error && !error.message.toLowerCase().includes("not found")) {
      return send({ error: "تعذر التحقق من حساب الدعوة." }, 500);
    }
    invitedUserExists = !!data.user &&
      (data.user.email ?? "").trim().toLowerCase() === application.email.trim().toLowerCase();
  }

  // If the recorded Auth user is missing (or its email no longer matches),
  // perform the same bounded email/metadata reconciliation used for retries.
  // This prevents a recreated account with the same email from being reported
  // as a clean rollback merely because the old user ID was deleted.
  if (invitedUserExists !== true) {
    // Do not use a stale/deleted/mismatched recorded ID when reconciling membership.
    matchedInviteUserId = null;
    for (let page = 1; page <= 5; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) return send({ error: "تعذر فحص حسابات الدعوة المرتبطة بالطلب." }, 500);
      const expectedEmail = application.email.trim().toLowerCase();
      const emailMatches = (data.users ?? []).filter(user =>
        (user.email ?? "").trim().toLowerCase() === expectedEmail
      );
      if (emailMatches.length > 0) invitationEmailMatchFound = true;
      invitationEmailMatchCount += emailMatches.length;
      const matches = emailMatches.filter(user =>
        user.user_metadata?.tenant_application_id === body.applicationId
      );
      invitationMetadataMatchCount += matches.length;
      if (matches.length === 1 && !matchedInviteUserId) matchedInviteUserId = matches[0].id;
      if (invitationMetadataMatchCount > 1) break;
      if ((data.users ?? []).length < 1000) {
        invitationScanComplete = true;
        break;
      }
      if (page === 5) invitationScanComplete = false;
    }
    // A positive match is not conclusive until the bounded scan reaches
    // the end: another matching account may exist on a later page.
    invitedUserExists = !invitationScanComplete
      ? null
      : invitationMetadataMatchCount > 1 || invitationEmailMatchCount > 1
        ? null
        : invitationMetadataMatchCount === 1 || invitationEmailMatchFound
          ? true
          : false;
  } else {
    invitationScanComplete = true;
  }
  let membershipTenantId = operation?.tenant_id ?? null;
  if (!membershipTenantId && tenantExists) {
    const { data: tenant, error: tenantLookupError } = await admin.from("tenants")
      .select("id").eq("slug", `application-${body.applicationId}`).maybeSingle();
    if (tenantLookupError) return send({ error: "تعذر تحديد مساحة النشاط المرتبطة بالطلب." }, 500);
    membershipTenantId = tenant?.id ?? null;
  }
  if (operation?.membership_id) {
    // A recorded membership ID is only evidence when it still belongs to the
    // exact tenant and invite identity reconciled above. An unrelated/stale
    // membership row must never make onboarding appear complete.
    const { data, error } = await admin.from("tenant_memberships")
      .select("id,tenant_id,user_id").eq("id", operation.membership_id).maybeSingle();
    if (error) return send({ error: "تعذر التحقق من عضوية النشاط." }, 500);
    membershipExists = !!data && !!membershipTenantId && !!matchedInviteUserId &&
      data.tenant_id === membershipTenantId && data.user_id === matchedInviteUserId;
  } else if (membershipTenantId && matchedInviteUserId) {
    const { data, error } = await admin.from("tenant_memberships").select("id")
      .eq("tenant_id", membershipTenantId).eq("user_id", matchedInviteUserId).maybeSingle();
    if (error) return send({ error: "تعذر التحقق من عضوية النشاط." }, 500);
    membershipExists = !!data;
  }

  let assessment = "manual_review_required";
  if (!operation) assessment = "missing_operation_record";
  else if (operation.state === "completed" && application.status === "approved" && tenantExists && tenantSettingsExists && invitedUserExists && membershipExists) assessment = "consistent_completed";
  else if (operation.state === "rolled_back" && application.status === "pending" && !tenantExists && !tenantSettingsExists && invitedUserExists === false && !membershipExists) assessment = "rolled_back_cleanly";
  else if (operation.state === "processing" || operation.state === "recovery_required") assessment = "reconciliation_required";
  else assessment = "state_mismatch";

  return send({
    applicationStatus: application.status,
    operation: operation ? {
      state: operation.state,
      step: operation.step,
      updatedAt: operation.updated_at,
      hasRecordedError: !!operation.last_error,
    } : null,
    resources: {
      tenantExists,
      tenantSettingsExists,
      invitedUserExists,
      invitationIdentityRecorded: !!operation?.invited_user_id,
      invitationMetadataMatchCount,
      invitationScanComplete,
      membershipExists,
    },
    assessment,
    safeToRetry: assessment === "rolled_back_cleanly",
    note: "هذا فحص للقراءة فقط؛ لا يرسل دعوات ولا ينشئ أو يحذف أي بيانات.",
  });
});
