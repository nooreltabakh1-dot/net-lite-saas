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

function json(body: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  const respond = (body: unknown, status = 200) => json(body, status, origin);

  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return respond({ error: "Method not allowed" }, 405);
    const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token) return respond({ error: "يجب تسجيل الدخول أولاً." }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  if (!supabaseUrl) return respond({ error: "إعدادات الخادم غير مكتملة." }, 500);
  const isProductionProject = supabaseUrl === "https://jinagoojhznhrnsxexvb.supabase.co";
  const configuredInviteRedirect = Deno.env.get("TENANT_APPLICATION_INVITE_REDIRECT_URL")?.trim() ?? "";
  const inviteRedirectUrl = configuredInviteRedirect || (
    isProductionProject ? "https://net.lite1.workers.dev/reset-password?flow=invite" : ""
  );
  const configuredAllowedOrigins = (Deno.env.get("TENANT_APPLICATION_ALLOWED_ORIGINS") ?? "")
    .split(",").map((value) => value.trim()).filter(Boolean);
  const allowedOrigins = new Set(
    configuredAllowedOrigins.length > 0
      ? configuredAllowedOrigins
      : isProductionProject ? ["https://net.lite1.workers.dev"] : [],
  );
  const configuredAllowedHostnames = (Deno.env.get("TURNSTILE_ALLOWED_HOSTNAMES") ?? "")
    .split(",").map((value) => value.trim().toLowerCase()).filter(Boolean);
  const allowedHostnames = new Set(
    configuredAllowedHostnames.length > 0
      ? configuredAllowedHostnames
      : isProductionProject ? ["net.lite1.workers.dev"] : [],
  );
  let validInviteRedirect = false;
  try {
    const inviteUrl = new URL(inviteRedirectUrl);
    validInviteRedirect = inviteUrl.protocol === "https:"
      && allowedOrigins.has(inviteUrl.origin)
      && allowedHostnames.has(inviteUrl.hostname.toLowerCase())
      && inviteUrl.pathname === "/reset-password"
      && inviteUrl.searchParams.get("flow") === "invite"
      && [...inviteUrl.searchParams.keys()].every((key) => key === "flow")
      && !inviteUrl.username
      && !inviteUrl.password
      && !inviteUrl.hash;
  } catch {
    validInviteRedirect = false;
  }
  if (!validInviteRedirect) {
    return respond({ error: "رابط تفعيل حساب التاجر غير مضبوط لبيئة التشغيل الحالية." }, 503);
  }

  const publishableKey = readConfiguredKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
  const secretKey = readConfiguredKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  if (!publishableKey || !secretKey) {
    return respond({ error: "إعدادات الخادم غير مكتملة." }, 500);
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
    return respond({ error: "يلزم إكمال التحقق الإضافي بحساب المالك أولًا." }, 403);
  }
  const { data: userData, error: userError } = await userClient.auth.getUser(token);
  if (userError || !userData.user) return respond({ error: "جلسة الدخول غير صالحة." }, 401);

  const { data: ownerMfaVerified, error: ownerMfaError } = await userClient.rpc("is_owner");
  if (ownerMfaError || ownerMfaVerified !== true) {
    return respond({ error: "يجب التحقق باستخدام تطبيق المصادقة الخاص بمالك المنصة." }, 403);
  }

  const { data: role, error: roleError } = await admin
    .from("user_roles")
    .select("role")
    .eq("user_id", userData.user.id)
    .eq("role", "owner")
    .maybeSingle();
  if (roleError || !role) return respond({ error: "هذه العملية متاحة لمالك المنصة فقط." }, 403);

  let body: { applicationId?: string };
  try {
    const declaredLength = Number(req.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > 4096) return respond({ error: "حجم الطلب أكبر من المسموح." }, 413);
    const reader = req.body?.getReader();
    if (!reader) return respond({ error: "الطلب غير صحيح." }, 400);
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > 4096) {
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
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return respond({ error: "الطلب غير صحيح." }, 400);
    body = parsed as typeof body;
  } catch {
    return respond({ error: "الطلب غير صحيح." }, 400);
  }
  if (!body.applicationId || !/^[0-9a-f-]{36}$/i.test(body.applicationId)) {
    return respond({ error: "رقم الطلب غير صحيح." }, 400);
  }

  const { data: priorOperation, error: priorOperationError } = await admin
    .from("tenant_application_onboarding")
    .select("state")
    .eq("application_id", body.applicationId)
    .maybeSingle();
  if (priorOperationError) return respond({ error: "تعذر التحقق من سجل تجهيز التاجر." }, 500);
  if (priorOperation && priorOperation.state !== "rolled_back") {
    return respond({ error: "يوجد سجل تجهيز سابق يحتاج إلى مراجعة آمنة قبل إعادة المحاولة." }, 409);
  }
  const { data: preexistingTenant, error: preexistingTenantError } = await admin.from("tenants")
    .select("id").eq("slug", `application-${body.applicationId}`).maybeSingle();
  if (preexistingTenantError) return respond({ error: "تعذر التحقق من مساحة النشاط السابقة." }, 500);
  if (preexistingTenant) return respond({ error: "توجد مساحة نشاط مرتبطة بهذا الطلب بالفعل؛ استخدم فحص حالة التجهيز قبل أي محاولة جديدة." }, 409);

  // A previous invite may have reached Auth even if its response/checkpoint was
  // lost. Never retry a rolled-back operation while the application email
  // already belongs to an Auth user, or while the bounded scan is inconclusive.
  if (priorOperation?.state === "rolled_back") {
    let existingInviteUser = false;
    let inviteScanComplete = false;
    const applicationEmail = (await admin.from("tenant_applications")
      .select("email").eq("id", body.applicationId).maybeSingle()).data?.email;
    if (!applicationEmail) return respond({ error: "تعذر التحقق من بريد طلب الانضمام قبل إعادة المحاولة." }, 500);
    for (let page = 1; page <= 5; page++) {
      const { data: usersPage, error: usersError } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
      if (usersError) return respond({ error: "تعذر التحقق من حسابات البريد المرتبطة بالطلب؛ يلزم الفحص اليدوي." }, 500);
      existingInviteUser = (usersPage.users ?? []).some(user =>
        (user.email ?? "").trim().toLowerCase() === applicationEmail.trim().toLowerCase()
      );
      if (existingInviteUser) break;
      if ((usersPage.users ?? []).length < 1000) {
        inviteScanComplete = true;
        break;
      }
    }
    if (existingInviteUser || !inviteScanComplete) {
      return respond({
        error: existingInviteUser
          ? "يوجد حساب بهذا البريد بالفعل بعد محاولة تجهيز سابقة؛ يلزم فحص الحالة يدويًا قبل أي إعادة محاولة."
          : "تعذر استكمال فحص حسابات البريد؛ أوقفنا إعادة المحاولة حفاظًا على سلامة الحسابات.",
      }, 409);
    }
  }

  const { data: targetApplication, error: targetApplicationError } = await admin
    .from("tenant_applications")
    .select("id,status")
    .eq("id", body.applicationId)
    .maybeSingle();
  if (targetApplicationError) return respond({ error: "تعذر التحقق من حالة الطلب." }, 500);
  if (!targetApplication || targetApplication.status !== "pending") {
    return respond({ error: "الطلب غير متاح للموافقة أو تمت مراجعته بالفعل." }, 409);
  }

  const { data: inviteAllowed, error: inviteLimitError } = await admin.rpc(
    "consume_owner_email_invite_rate_limit",
    { p_owner_id: userData.user.id },
  );
  if (inviteLimitError) {
    console.error("Owner invitation rate-limit check failed", inviteLimitError.message);
    return respond({ error: "تعذر التحقق من حد إرسال الدعوات. حاول مرة أخرى." }, 503);
  }
  if (inviteAllowed !== true) {
    return respond({ error: "تم الوصول إلى الحد المسموح لدعوات البريد: 5 دعوات في الساعة." }, 429);
  }

  const { data: application, error: claimError } = await admin
    .from("tenant_applications")
    .update({ status: "inviting", reviewed_at: new Date().toISOString(), reviewed_by: userData.user.id })
    .eq("id", body.applicationId)
    .eq("status", "pending")
    .select("id, contact_name, business_name, email")
    .maybeSingle();

  if (claimError) return respond({ error: "تعذر تحديث الطلب." }, 500);
  if (!application) return respond({ error: "تمت مراجعة هذا الطلب بالفعل أو لم يعد متاحًا." }, 409);

  let tenantId: string | null = null;
  let tenantCreatedByAttempt = false;
  let invitedUserId: string | null = null;
  try {

    const operationWrite = priorOperation
      ? await admin.from("tenant_application_onboarding").update({
          tenant_id: null, invited_user_id: null, membership_id: null,
          step: "claimed", state: "processing", last_error: null,
          started_by: userData.user.id, updated_at: new Date().toISOString(),
          completed_at: null,
        }).eq("application_id", application.id)
      : await admin.from("tenant_application_onboarding").insert({
          application_id: application.id,
          started_by: userData.user.id,
          step: "claimed",
          state: "processing",
        });
    if (operationWrite.error) throw new Error("تعذر إنشاء سجل آمن لعملية تجهيز التاجر.");

    // The application-derived slug makes a tenant created just before a
    // process interruption discoverable without guessing by business name.
    const slug = `application-${application.id}`;
    const { data: tenant, error: tenantError } = await admin
      .from("tenants")
      .insert({ name: application.business_name, slug, status: "active" })
      .select("id,name")
      .single();
    if (tenantError || !tenant) throw new Error("تعذر إنشاء مساحة النشاط.");
    tenantId = tenant.id;
    tenantCreatedByAttempt = true;
    const { error: tenantCheckpointError } = await admin.from("tenant_application_onboarding")
      .update({ tenant_id: tenantId, step: "tenant_created", updated_at: new Date().toISOString() })
      .eq("application_id", application.id);
    if (tenantCheckpointError) throw new Error("تم إنشاء مساحة النشاط لكن تعذر حفظ سجل الاستعادة.");

    const { error: settingsError } = await admin.from("tenant_settings").insert({
      tenant_id: tenantId,
      business_name: application.business_name,
    });
    if (settingsError) throw new Error("تعذر تجهيز إعدادات النشاط.");
    const { error: settingsCheckpointError } = await admin.from("tenant_application_onboarding")
      .update({ step: "settings_created", updated_at: new Date().toISOString() })
      .eq("application_id", application.id);
    if (settingsCheckpointError) throw new Error("تعذر حفظ تقدم تجهيز إعدادات النشاط.");

    const { data: inviteData, error: inviteError } = await admin.auth.admin.inviteUserByEmail(
      application.email,
      {
        data: {
          contact_name: application.contact_name,
          business_name: application.business_name,
          tenant_application_id: application.id,
        },
        redirectTo: inviteRedirectUrl,
      },
    );
    if (inviteError || !inviteData.user) throw new Error(
      inviteError?.message?.includes("already") ? "هذا البريد لديه حساب بالفعل. اطلب من صاحبه تسجيل الدخول أو استخدم بريدًا آخر." : "تعذر إرسال دعوة البريد الإلكتروني. تحقق من إعدادات البريد ثم حاول مرة أخرى.",
    );
    invitedUserId = inviteData.user.id;
    const { error: inviteCheckpointError } = await admin.from("tenant_application_onboarding")
      .update({ invited_user_id: invitedUserId, step: "user_invited", updated_at: new Date().toISOString() })
      .eq("application_id", application.id);
    if (inviteCheckpointError) throw new Error("تم إرسال الدعوة لكن تعذر حفظ سجل الاستعادة.");

    const { data: membership, error: membershipError } = await admin.from("tenant_memberships").insert({
      tenant_id: tenantId,
      user_id: invitedUserId,
      role: "owner",
      status: "active",
    }).select("id").single();
    if (membershipError || !membership) throw new Error("تم إنشاء الدعوة لكن تعذر ربط الحساب بمساحة النشاط.");
    const { error: membershipCheckpointError } = await admin.from("tenant_application_onboarding")
      .update({ membership_id: membership.id, step: "membership_created", updated_at: new Date().toISOString() })
      .eq("application_id", application.id);
    if (membershipCheckpointError) throw new Error("تم ربط الحساب لكن تعذر حفظ سجل الاستعادة.");

    const { data: finishedApplication, error: finishError } = await admin.from("tenant_applications")
      .update({ status: "approved", reviewed_at: new Date().toISOString(), reviewed_by: userData.user.id })
      .eq("id", application.id)
      .eq("status", "inviting")
      .select("id")
      .maybeSingle();
    if (finishError || !finishedApplication) {
      throw new Error("تعذر تأكيد حالة الطلب بعد إرسال الدعوة؛ سيتم التراجع عن خطوات إنشاء الحساب.");
    }

    const { error: completedOperationError } = await admin.from("tenant_application_onboarding")
      .update({ state: "completed", step: "completed", completed_at: new Date().toISOString(), updated_at: new Date().toISOString(), last_error: null })
      .eq("application_id", application.id);
    if (completedOperationError) throw new Error("تم تجهيز الحساب لكن تعذر إغلاق سجل العملية.");



    // Move the browser subscription saved before sign-in into the merchant's account.
    // Push delivery itself is performed by the Cloudflare app server, where VAPID keys live.
    let pushSubscriptionTransferred = false;
    const { data: pendingPush, error: pendingPushError } = await admin
      .from("pending_application_push_subscriptions")
      .select("endpoint,p256dh,auth_secret,expiration_time,user_agent")
      .eq("application_id", application.id)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();
    if (pendingPushError) {
      console.warn("Could not load pending application push subscription", pendingPushError.message);
    } else if (pendingPush) {
      const { error: transferError } = await admin.from("push_subscriptions").insert({
        user_id: invitedUserId,
        tenant_id: tenantId,
        endpoint: pendingPush.endpoint,
        p256dh: pendingPush.p256dh,
        auth_secret: pendingPush.auth_secret,
        expiration_time: pendingPush.expiration_time,
        user_agent: pendingPush.user_agent,
        enabled: true,
      });
      if (!transferError) {
        pushSubscriptionTransferred = true;
        await admin.from("pending_application_push_subscriptions")
          .delete().eq("application_id", application.id);
      } else {
        console.warn("Could not transfer pending application push subscription", transferError.message);
      }
    }

    return respond({
      success: true,
      message: "تم قبول التاجر وإرسال رابط التفعيل إلى بريده الإلكتروني.",
      tenantId,
      userId: invitedUserId,
      pushSubscriptionTransferred,
    });
  } catch (error) {
    // Keep the request visibly in progress while compensating for the
    // non-transactional Auth + database onboarding sequence.
    const recoveryState = await admin.from("tenant_applications")
      .update({ status: "inviting", reviewed_at: new Date().toISOString(), reviewed_by: userData.user.id })
      .eq("id", application.id)
      .select("id")
      .maybeSingle();

    const rollbackErrors: string[] = [];
    if (recoveryState.error) {
      console.error("Could not mark tenant application as recovering", recoveryState.error.message);
    }

    if (invitedUserId) {
      const { error: deleteUserError } = await admin.auth.admin.deleteUser(invitedUserId);
      if (deleteUserError) rollbackErrors.push("تعذر حذف حساب الدعوة الذي تم إنشاؤه");
    }

    if (tenantId && tenantCreatedByAttempt) {
      const { error: deleteTenantError } = await admin.from("tenants").delete().eq("id", tenantId);
      if (deleteTenantError) rollbackErrors.push("تعذر حذف مساحة النشاط التي تم إنشاؤها");
    }

    if (rollbackErrors.length === 0) {
      const { error: ledgerRollbackError } = await admin.from("tenant_application_onboarding")
        .update({ state: "rolled_back", last_error: error instanceof Error ? error.message.slice(0, 500) : "تعذر إكمال العملية", updated_at: new Date().toISOString() })
        .eq("application_id", application.id);
      if (ledgerRollbackError) rollbackErrors.push("تعذر تحديث سجل الاستعادة");
    }

    if (rollbackErrors.length === 0) {
      const { data: resetApplication, error: resetError } = await admin.from("tenant_applications")
        .update({ status: "pending", reviewed_at: null, reviewed_by: null })
        .eq("id", application.id)
        .select("id")
        .maybeSingle();
      if (resetError || !resetApplication) {
        rollbackErrors.push("تعذر إعادة الطلب إلى قائمة المراجعة");
      }
    }

    if (rollbackErrors.length > 0) {
      const { error: ledgerRecoveryError } = await admin.from("tenant_application_onboarding")
        .update({ state: "recovery_required", last_error: rollbackErrors.join("; ").slice(0, 1000), updated_at: new Date().toISOString() })
        .eq("application_id", application.id);
      if (ledgerRecoveryError) rollbackErrors.push("تعذر تحديث سجل الاستعادة الدائم");
      const { error: retryRecoveryStateError } = await admin.from("tenant_applications")
        .update({ status: "inviting", reviewed_at: new Date().toISOString(), reviewed_by: userData.user.id })
        .eq("id", application.id);
      if (retryRecoveryStateError) {
        rollbackErrors.push("تعذر إبقاء الطلب في حالة المعالجة اليدوية");
      }
      console.error("Tenant application rollback incomplete", {
        applicationId: application.id,
        rollbackErrors,
      });
      return respond({
        error: "حدث خطأ أثناء تجهيز الحساب ولم يكتمل التراجع تلقائيًا. تم الاحتفاظ بالطلب للمراجعة اليدوية. رقم الطلب: " + application.id,
      }, 500);
    }

    return respond({ error: error instanceof Error ? error.message : "تعذر إرسال الدعوة." }, 400);
  }
});
