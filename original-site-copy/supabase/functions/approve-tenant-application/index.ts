import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://net-lite-saas.nbebo1151.workers.dev",
  "http://localhost:3000",
]);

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
  if (!origin || !allowedOrigins.has(origin)) {
    return respond({ error: "عنوان الموقع غير معتمد." }, 403);
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token) return respond({ error: "يجب تسجيل الدخول أولاً." }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const publishableKeys = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
  const secretKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const legacyAnon = Deno.env.get("SUPABASE_ANON_KEY");
  const legacyService = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const publishableKey = publishableKeys ? JSON.parse(publishableKeys).default : legacyAnon;
  const secretKey = secretKeys ? JSON.parse(secretKeys).default : legacyService;
  if (!supabaseUrl || !publishableKey || !secretKey) {
    return respond({ error: "إعدادات الخادم غير مكتملة." }, 500);
  }

  const userClient = createClient(supabaseUrl, publishableKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await userClient.auth.getUser(token);
  if (userError || !userData.user) return respond({ error: "جلسة الدخول غير صالحة." }, 401);

  const { data: role, error: roleError } = await admin
    .from("user_roles")
    .select("role")
    .eq("user_id", userData.user.id)
    .eq("role", "owner")
    .maybeSingle();
  if (roleError || !role) return respond({ error: "هذه العملية متاحة لمالك المنصة فقط." }, 403);

  let body: { applicationId?: string };
  try { body = await req.json(); } catch { return respond({ error: "الطلب غير صحيح." }, 400); }
  if (!body.applicationId || !/^[0-9a-f-]{36}$/i.test(body.applicationId)) {
    return respond({ error: "رقم الطلب غير صحيح." }, 400);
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
  let invitedUserId: string | null = null;
  try {
    const slugBase = application.business_name.toLowerCase()
      .normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "merchant";
    const slug = `${slugBase}-${crypto.randomUUID().slice(0, 8)}`;

    const { data: tenant, error: tenantError } = await admin
      .from("tenants")
      .insert({ name: application.business_name, slug, status: "active" })
      .select("id")
      .single();
    if (tenantError || !tenant) throw new Error("تعذر إنشاء مساحة النشاط.");
    tenantId = tenant.id;

    const { error: settingsError } = await admin.from("tenant_settings").insert({
      tenant_id: tenantId,
      business_name: application.business_name,
    });
    if (settingsError) throw new Error("تعذر تجهيز إعدادات النشاط.");

    const { data: inviteData, error: inviteError } = await admin.auth.admin.inviteUserByEmail(
      application.email,
      {
        data: { contact_name: application.contact_name, business_name: application.business_name },
        redirectTo: `${origin}/reset-password`,
      },
    );
    if (inviteError || !inviteData.user) throw new Error(
      inviteError?.message?.includes("already") ? "هذا البريد لديه حساب بالفعل. اطلب من صاحبه تسجيل الدخول أو استخدم بريدًا آخر." : "تعذر إرسال دعوة البريد الإلكتروني. تحقق من إعدادات البريد ثم حاول مرة أخرى.",
    );
    invitedUserId = inviteData.user.id;

    const { data: membership, error: membershipError } = await admin.from("tenant_memberships").insert({
      tenant_id: tenantId,
      user_id: invitedUserId,
      role: "owner",
      status: "active",
    }).select("id").single();
    if (membershipError || !membership) throw new Error("تم إنشاء الدعوة لكن تعذر ربط الحساب بمساحة النشاط.");

    const { data: finishedApplication, error: finishError } = await admin.from("tenant_applications")
      .update({ status: "approved", reviewed_at: new Date().toISOString(), reviewed_by: userData.user.id })
      .eq("id", application.id)
      .eq("status", "inviting")
      .select("id")
      .maybeSingle();
    if (finishError || !finishedApplication) {
      throw new Error("تعذر تأكيد حالة الطلب بعد إرسال الدعوة؛ سيتم التراجع عن خطوات إنشاء الحساب.");
    }

    // Service-role writes bypass auth.uid()-based table triggers. Append the
    // verified owner and related onboarding rows from this trusted server function.
    const { error: auditError } = await admin.from("platform_audit_log").insert([
      {
        actor_user_id: userData.user.id,
        action: "UPDATE",
        entity_table: "tenant_applications",
        entity_id: application.id,
        old_status: "inviting",
        new_status: "approved",
      },
      {
        actor_user_id: userData.user.id,
        action: "INSERT",
        entity_table: "tenants",
        entity_id: tenantId,
        old_status: null,
        new_status: "active",
      },
      {
        actor_user_id: userData.user.id,
        action: "INSERT",
        entity_table: "tenant_memberships",
        entity_id: membership.id,
        old_status: null,
        new_status: "active",
      },
    ]);
    if (auditError) {
      console.error("Could not record platform application approval audit event", auditError.message);
      throw new Error("تعذر توثيق عملية القبول؛ تم إلغاء إجراءات إنشاء النشاط والدعوة ويمكنك المحاولة مرة أخرى.");
    }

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

    if (tenantId) {
      const { error: deleteTenantError } = await admin.from("tenants").delete().eq("id", tenantId);
      if (deleteTenantError) rollbackErrors.push("تعذر حذف مساحة النشاط التي تم إنشاؤها");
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
