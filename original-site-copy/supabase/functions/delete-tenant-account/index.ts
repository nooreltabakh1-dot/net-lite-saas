import { createClient } from "npm:@supabase/supabase-js@2";
import {
  DELETION_STORAGE_BATCH_SIZE,
  DELETION_STORAGE_MAX_BATCHES_PER_REQUEST,
  groupDeletionStorageItems,
  type DeletionStorageItem,
} from "../../../src/lib/resumable-deletion.ts";

const allowedOrigins = new Set([
  "https://net-lite-saas.nbebo1151.workers.dev",
  "http://localhost:3000",
]);

function response(body: unknown, status = 200, origin = "https://net-lite-saas.nbebo1151.workers.dev") {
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
  const corsOrigin = allowedOrigins.has(origin) ? origin : "https://net-lite-saas.nbebo1151.workers.dev";
  if (req.method === "OPTIONS") return new Response("ok", {
    headers: {
      "Access-Control-Allow-Origin": corsOrigin,
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    },
  });
  if (req.method !== "POST") return response({ error: "Method not allowed" }, 405, corsOrigin);
  if (!allowedOrigins.has(origin)) return response({ error: "عنوان الموقع غير معتمد." }, 403, corsOrigin);

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\\s+/i, "");
  if (!token) return response({ error: "يجب تسجيل الدخول أولاً." }, 401, corsOrigin);

  let body: { confirmation?: string };
  try { body = await req.json(); } catch { return response({ error: "الطلب غير صحيح." }, 400, corsOrigin); }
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
  const userId = authData.user.id;

  const { data: platformRole, error: platformRoleError } = await admin
    .from("user_roles").select("role").eq("user_id", userId).eq("role", "owner").maybeSingle();
  if (platformRoleError) return response({ error: "تعذر التحقق من صلاحيات الحساب." }, 500, corsOrigin);
  if (platformRole) return response({ error: "لا يمكن حذف حساب مالك المنصة من إعدادات التاجر." }, 403, corsOrigin);

  // The RPC validates the active merchant owner on first entry, freezes tenant
  // access, snapshots every Storage path, and returns the existing open job on retries.
  const { data: jobId, error: beginError } = await admin.rpc("begin_tenant_account_deletion", {
    p_user_id: userId,
  });
  if (beginError || typeof jobId !== "string") {
    console.error("[Tenant account deletion] could not begin/resume job", beginError);
    return response({ error: "تعذر بدء أو استكمال عملية حذف النشاط. لم يتم تأكيد اكتمال الحذف." }, 500, corsOrigin);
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
    if (finalizeError || deletionUserId !== userId) {
      throw new Error("تعذر إكمال حذف بيانات النشاط: " + (finalizeError?.message ?? "تعذر مطابقة الحساب"));
    }

    const { error: deleteUserError } = await admin.auth.admin.deleteUser(userId);
    if (deleteUserError) {
      await releaseJob(deleteUserError.message);
      return response({
        pending: true,
        stage: "auth_pending",
        message: "تم حذف بيانات النشاط والملفات، ويتبقى إغلاق حساب تسجيل الدخول. اضغط «متابعة الحذف» لإعادة المحاولة.",
      }, 202, corsOrigin);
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
