import { createClient } from "npm:@supabase/supabase-js@2";
import {
  DELETION_STORAGE_BATCH_SIZE,
  DELETION_STORAGE_MAX_BATCHES_PER_REQUEST,
  groupDeletionStorageItems,
  type DeletionStorageItem,
} from "./resumable-deletion.ts";

const allowedOrigins = new Set([
  "https://net.lite1.workers.dev",
  "http://localhost:3000",
]);

function response(body: unknown, status = 200, origin = "https://net.lite1.workers.dev") {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

function readConfiguredKey(jsonEnvName: string, legacyEnvName: string): string | null {
  const jsonValue = Deno.env.get(jsonEnvName);
  if (jsonValue !== undefined) {
    try {
      const parsed: unknown = JSON.parse(jsonValue);
      if (parsed && typeof parsed === "object" && "default" in parsed &&
        typeof (parsed as { default?: unknown }).default === "string" &&
        (parsed as { default: string }).default.length > 0) {
        return (parsed as { default: string }).default;
      }
    } catch {
      return null;
    }
    return null;
  }
  return Deno.env.get(legacyEnvName) || null;
}


Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin") ?? "";
  const corsOrigin = allowedOrigins.has(origin) ? origin : "https://net.lite1.workers.dev";
  if (req.method === "OPTIONS") return new Response("ok", {
    headers: {
      "Access-Control-Allow-Origin": corsOrigin,
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    },
  });
  if (req.method !== "POST") return response({ error: "Method not allowed" }, 405, corsOrigin);
  if (!allowedOrigins.has(origin)) return response({ error: "عنوان الموقع غير معتمد." }, 403, corsOrigin);

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return response({ error: "يجب تسجيل الدخول أولاً." }, 401, corsOrigin);

  let body: { confirmation?: string; targetTenantId?: string; reason?: string };
  try {
    const declaredLength = Number(req.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > 8192) return response({ error: "حجم الطلب أكبر من المسموح." }, 413, corsOrigin);
    const reader = req.body?.getReader();
    if (!reader) return response({ error: "الطلب غير صحيح." }, 400, corsOrigin);
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > 8192) {
        await reader.cancel();
        return response({ error: "حجم الطلب أكبر من المسموح." }, 413, corsOrigin);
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
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return response({ error: "الطلب غير صحيح." }, 400, corsOrigin);
    body = parsed as typeof body;
  } catch {
    return response({ error: "الطلب غير صحيح." }, 400, corsOrigin);
  }
  if (body.confirmation !== "DELETE") return response({ error: "تأكيد الحذف غير صحيح." }, 400, corsOrigin);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const publishableKey = readConfiguredKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
  const secretKey = readConfiguredKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !publishableKey || !secretKey) {
    return response({ error: "إعدادات الخادم غير مكتملة." }, 500, corsOrigin);
  }

  const userClient = createClient(supabaseUrl, publishableKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: authData, error: authError } = await userClient.auth.getUser(token);
  if (authError || !authData.user) return response({ error: "جلسة الدخول غير صالحة." }, 401, corsOrigin);
  const actorUserId = authData.user.id;

  const { data: maintenanceAllowed, error: maintenanceError } =
    await userClient.rpc("is_platform_maintenance_allowed");
  if (maintenanceError) {
    const missingRpc = maintenanceError.code === "PGRST202" || maintenanceError.code === "42883";
    if (!missingRpc) return response({ error: "تعذر التحقق من حالة صيانة المنصة." }, 503, corsOrigin);
  } else if (maintenanceAllowed !== true) {
    return response({ error: "الموقع تحت التحديث. لا يمكن تنفيذ هذه العملية حاليًا." }, 503, corsOrigin);
  }

  const { data: platformRole, error: platformRoleError } = await admin
    .from("user_roles").select("role").eq("user_id", actorUserId).eq("role", "owner").maybeSingle();
  if (platformRoleError) return response({ error: "تعذر التحقق من صلاحيات الحساب." }, 500, corsOrigin);
  if (platformRole) {
    const { data: claims, error: claimsError } = await userClient.auth.getClaims(token);
    if (claimsError || claims?.claims?.aal !== "aal2") {
      return response({ error: "يجب إكمال التحقق الإضافي بحساب مالك المنصة أولًا." }, 403, corsOrigin);
    }
    const { data: ownerMfaVerified, error: ownerMfaError } = await userClient.rpc("is_owner");
    if (ownerMfaError || ownerMfaVerified !== true) {
      return response({ error: "يجب التحقق باستخدام تطبيق المصادقة الخاص بمالك المنصة." }, 403, corsOrigin);
    }
  }

  let targetUserId: string | null = actorUserId;
  let targetTenantId: string | null = null;
  if (platformRole) {
    if (!body.targetTenantId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.targetTenantId)) {
      return response({ error: "يجب تحديد النشاط المراد حذفه." }, 400, corsOrigin);
    }
    targetTenantId = body.targetTenantId;
    const [{ data: ownerTenantId, error: ownerTenantError }, { data: releaseSettings, error: releaseError }] = await Promise.all([
      userClient.rpc("platform_owner_tenant_id"),
      admin.from("platform_release_settings").select("test_tenant_id").eq("id", true).maybeSingle(),
    ]);
    if (ownerTenantError || releaseError) return response({ error: "تعذر التحقق من الحسابات المستثناة." }, 500, corsOrigin);
    if (targetTenantId === ownerTenantId || targetTenantId === releaseSettings?.test_tenant_id) {
      return response({ error: "لا يمكن حذف حساب مالك المنصة أو الحساب التجريبي." }, 403, corsOrigin);
    }

    // An open job is authoritative on retries, including orphan jobs whose
    // user_id is intentionally NULL after the tenant row has been removed.
    const { data: openJob, error: openJobError } = await admin.from("tenant_account_deletion_jobs")
      .select("id,user_id").eq("tenant_id", targetTenantId).neq("status", "completed").maybeSingle();
    if (openJobError) return response({ error: "تعذر التحقق من عملية الحذف السابقة." }, 500, corsOrigin);
    if (openJob) {
      targetUserId = openJob.user_id;
    } else {
      const { data: tenant, error: tenantError } = await admin.from("tenants").select("id,status").eq("id", targetTenantId).maybeSingle();
      if (tenantError) return response({ error: "تعذر التحقق من النشاط المطلوب." }, 500, corsOrigin);
      if (!tenant) return response({ error: "النشاط المطلوب غير موجود." }, 404, corsOrigin);

      const { data: membership, error: membershipError } = await admin.from("tenant_memberships")
        .select("user_id").eq("tenant_id", targetTenantId).eq("role", "owner").eq("status", "active").maybeSingle();
      if (membershipError) return response({ error: "تعذر تحديد مالك النشاط." }, 500, corsOrigin);

      if (membership) {
        targetUserId = membership.user_id;
      } else {
        const { data: anyMembership, error: anyMembershipError } = await admin.from("tenant_memberships")
          .select("tenant_id").eq("tenant_id", targetTenantId).limit(1);
        if (anyMembershipError) return response({ error: "تعذر التحقق من عضويات النشاط." }, 500, corsOrigin);
        if (anyMembership?.length) {
          return response({ error: "النشاط يحتوي على عضويات غير نشطة أو غير مكتملة؛ أوقفنا الحذف لمراجعتها أولًا." }, 409, corsOrigin);
        }
        targetUserId = null;
      }
    }
  } else if (body.targetTenantId) {
    return response({ error: "غير مصرح بحذف نشاط تاجر آخر." }, 403, corsOrigin);
  }

  if (targetUserId) {
    const { data: targetPlatformRole, error: targetRoleError } = await admin
      .from("user_roles").select("role").eq("user_id", targetUserId).eq("role", "owner").maybeSingle();
    if (targetRoleError) return response({ error: "تعذر التحقق من حساب مالك النشاط." }, 500, corsOrigin);
    if (targetPlatformRole) return response({ error: "لا يمكن حذف حساب مالك المنصة." }, 403, corsOrigin);
  }

  // Platform deletion is tenant-scoped and supports a true orphan with NULL
  // user_id. Merchant self-service keeps its existing RPC contract.
  const { data: jobId, error: beginError } = platformRole
    ? await admin.rpc("begin_tenant_account_deletion_for_tenant", {
        p_tenant_id: targetTenantId,
        p_user_id: targetUserId,
      })
    : await admin.rpc("begin_tenant_account_deletion", {
        p_user_id: targetUserId,
      });
  if (beginError || typeof jobId !== "string") {
    console.error("[Tenant account deletion] could not begin/resume job", beginError);
    return response({ error: "تعذر بدء أو استكمال عملية حذف النشاط. لم يتم تأكيد اكتمال الحذف." }, 500, corsOrigin);
  }

  const deletionReason = typeof body.reason === "string" ? body.reason.trim().slice(0, 1000) : "";
  if (deletionReason) {
    const { error: reasonError } = await admin.from("tenant_account_deletion_jobs")
      .update({ deletion_reason: deletionReason, updated_at: new Date().toISOString() })
      .eq("id", jobId).neq("status", "completed");
    if (reasonError) {
      console.error("[Tenant account deletion] could not save optional deletion reason", reasonError);
      return response({ error: "تعذر حفظ سبب الحذف؛ لم نكمل عملية الحذف." }, 500, corsOrigin);
    }
  }

  const claimTime = new Date();
  const leaseExpiredAt = new Date(claimTime.getTime() - 5 * 60_000).toISOString();
  const claimPatch = { claimed_at: claimTime.toISOString(), updated_at: claimTime.toISOString(), last_error: null };
  let { data: claim, error: claimError } = await admin.from("tenant_account_deletion_jobs")
    .update(claimPatch).eq("id", jobId).neq("status", "completed")
    .is("claimed_at", null).select("id,status").maybeSingle();
  if (!claim && !claimError) {
    const retryClaim = await admin.from("tenant_account_deletion_jobs")
      .update(claimPatch).eq("id", jobId).neq("status", "completed")
      .lt("claimed_at", leaseExpiredAt).select("id,status").maybeSingle();
    claim = retryClaim.data;
    claimError = retryClaim.error;
  }
  if (claimError) return response({ error: "تعذر حجز متابعة عملية الحذف." }, 500, corsOrigin);
  if (!claim) return response({
    pending: true,
    stage: "processing",
    message: "عملية الحذف قيد التنفيذ بالفعل. انتظر قليلًا ثم اضغط «متابعة الحذف» إذا لم يكتمل.",
  }, 202, corsOrigin);

  let activeClaimAt = claimTime;
  let finished = false;
  const releaseJob = async (message: string) => {
    await admin.from("tenant_account_deletion_jobs").update({
      claimed_at: null,
      last_error: message.slice(0, 500),
      updated_at: new Date().toISOString(),
    }).eq("id", jobId).eq("claimed_at", activeClaimAt.toISOString());
  };
  const renewLease = async () => {
    const next = new Date();
    const { data, error } = await admin.from("tenant_account_deletion_jobs").update({
      claimed_at: next.toISOString(), updated_at: next.toISOString(),
    }).eq("id", jobId).eq("claimed_at", activeClaimAt.toISOString())
      .select("id").maybeSingle();
    if (error || !data) throw new Error("فُقد حجز متابعة عملية الحذف.");
    activeClaimAt = next;
  };

  try {
    // Keep each invocation bounded. If more than 1,000 objects remain, the
    // same authenticated owner can resume from the durable queue in another call.
    for (let batch = 0; batch < DELETION_STORAGE_MAX_BATCHES_PER_REQUEST; batch += 1) {
      const { data: items, error: itemsError } = await admin.from("tenant_account_deletion_storage_items")
        .select("id,bucket_id,object_path").eq("job_id", jobId)
        .order("created_at", { ascending: true }).order("id", { ascending: true }).limit(DELETION_STORAGE_BATCH_SIZE);
      if (itemsError) throw new Error("تعذر قراءة قائمة ملفات الحذف: " + itemsError.message);
      if (!items?.length) break;

      const groupedItems = groupDeletionStorageItems(items as DeletionStorageItem[]);
      for (const bucketId of ["invoice-images", "platform-subscription-proofs"] as const) {
        const bucketItems = groupedItems[bucketId];
        if (!bucketItems.length) continue;
        await renewLease();
        const { error: storageError } = await admin.storage.from(bucketId)
          .remove(bucketItems.map((item) => item.object_path));
        if (storageError) throw new Error("تعذر حذف بعض ملفات التخزين: " + storageError.message);
        const { error: queueError } = await admin.from("tenant_account_deletion_storage_items")
          .delete().eq("job_id", jobId).in("id", bucketItems.map((item) => item.id));
        if (queueError) throw new Error("تم حذف الملفات لكن تعذر تحديث قائمة التنظيف: " + queueError.message);
      }
    }

    const { data: remaining, error: remainingError } = await admin.from("tenant_account_deletion_storage_items")
      .select("id").eq("job_id", jobId).limit(1);
    if (remainingError) throw new Error("تعذر التحقق من اكتمال حذف الملفات: " + remainingError.message);
    if (remaining?.length) {
      await releaseJob("Storage cleanup continues in bounded batches.");
      return response({
        pending: true,
        stage: "storage_pending",
        message: "تم تنظيف دفعة من الملفات، وما زال هناك ملفات أخرى. اضغط «متابعة الحذف» لإكمال العملية.",
      }, 202, corsOrigin);
    }

    const { data: deletionUserId, error: finalizeError } = await admin.rpc(
      "finalize_tenant_account_deletion_data",
      { p_job_id: jobId },
    );
    if (finalizeError || (deletionUserId && deletionUserId !== targetUserId)) {
      throw new Error("تعذر إكمال حذف بيانات النشاط: " + (finalizeError?.message ?? "تعذر مطابقة الحساب"));
    }

    // The finalizer returns a user id only when that Auth identity has no
    // remaining tenant memberships. Shared identities are intentionally kept.
    if (deletionUserId) {
      const { data: targetAuth, error: targetAuthLookupError } = await admin.auth.admin.getUserById(deletionUserId);
      if (targetAuthLookupError && targetAuthLookupError.status !== 404) {
        await releaseJob(targetAuthLookupError.message);
        return response({
          pending: true,
          stage: "auth_pending",
          message: "تم حذف بيانات النشاط والملفات، وتعذر التحقق من إغلاق حساب الدخول. اضغط «متابعة الحذف» لإعادة المحاولة.",
        }, 202, corsOrigin);
      }
      if (targetAuth?.user) {
        const { error: deleteUserError } = await admin.auth.admin.deleteUser(deletionUserId);
        if (deleteUserError) {
          await releaseJob(deleteUserError.message);
          return response({
            pending: true,
            stage: "auth_pending",
            message: "تم حذف بيانات النشاط والملفات، ويتبقى إغلاق حساب تسجيل الدخول. اضغط «متابعة الحذف» لإعادة المحاولة.",
          }, 202, corsOrigin);
        }
      }
    }

    const completedAt = new Date().toISOString();
    let completionSaved = false;
    for (let attempt = 0; attempt < 3 && !completionSaved; attempt += 1) {
      const { error } = await admin.from("tenant_account_deletion_jobs").update({
        status: "completed", completed_at: completedAt, claimed_at: null,
        last_error: null, updated_at: completedAt,
      }).eq("id", jobId);
      completionSaved = !error;
      if (error) console.error("[Tenant account deletion] could not mark job completed", error);
    }
    finished = true;
    return response({ success: true, completionRecorded: completionSaved }, 200, corsOrigin);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[Tenant account deletion] resumable job paused", { jobId, message });
    await releaseJob(message);
    const { data: currentJob } = await admin.from("tenant_account_deletion_jobs")
      .select("status").eq("id", jobId).maybeSingle();
    return response({
      pending: true,
      stage: currentJob?.status ?? "storage_pending",
      message: "لم تكتمل خطوة من خطوات الحذف. تم الاحتفاظ بحالة العملية ويمكنك الضغط على «متابعة الحذف» دون إعادة الخطوات التي اكتملت.",
    }, 202, corsOrigin);
  } finally {
    if (!finished) {
      // A released job is immediately resumable; an unhandled process crash
      // is recoverable automatically after the five-minute lease expires.
    }
  }
});
