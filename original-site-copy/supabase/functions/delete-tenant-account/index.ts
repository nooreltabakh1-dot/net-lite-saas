import { createClient } from "npm:@supabase/supabase-js@2";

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

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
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

  const { data: membership, error: membershipError } = await admin
    .from("tenant_memberships")
    .select("tenant_id, role, status")
    .eq("user_id", userId)
    .maybeSingle();
  if (membershipError) return response({ error: "تعذر التحقق من ملكية النشاط." }, 500, corsOrigin);
  if (!membership || membership.role !== "owner" || membership.status !== "active") {
    return response({ error: "حذف الحساب متاح لمالك النشاط فقط." }, 403, corsOrigin);
  }

  // Remove tenant invoice files before deleting the Auth user, which may own Storage objects.
  const imagePaths: string[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await admin
      .from("invoices")
      .select("image_path")
      .eq("tenant_id", membership.tenant_id)
      .not("image_path", "is", null)
      .range(from, from + 499);
    if (error) return response({ error: "تعذر تجهيز حذف صور الفواتير؛ لم يتم حذف الحساب." }, 500, corsOrigin);
    imagePaths.push(...(data ?? []).map((row) => row.image_path).filter((path): path is string => !!path));
    if ((data ?? []).length < 500) break;
  }
  // Paginate the cleanup queue too; a single PostgREST read can be capped at 1,000 rows.
  for (let from = 0; ; from += 500) {
    const { data, error } = await admin
      .from("invoice_image_cleanup_queue")
      .select("path")
      .eq("tenant_id", membership.tenant_id)
      .range(from, from + 499);
    if (error) return response({ error: "تعذر تجهيز حذف ملفات الفواتير؛ لم يتم حذف الحساب." }, 500, corsOrigin);
    imagePaths.push(...(data ?? []).map((row) => row.path).filter((path): path is string => !!path));
    if ((data ?? []).length < 500) break;
  }

  // Queue and invoice rows can reference the same object; remove each path once.
  const uniqueImagePaths = [...new Set(imagePaths)];
  for (let i = 0; i < uniqueImagePaths.length; i += 100) {
    const { error } = await admin.storage.from("invoice-images").remove(uniqueImagePaths.slice(i, i + 100));
    if (error) return response({ error: "تعذر حذف صور الفواتير؛ لم يتم حذف الحساب." }, 500, corsOrigin);
  }

  const proofPaths: string[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await admin
      .from("platform_subscription_requests")
      .select("proof_path")
      .eq("tenant_id", membership.tenant_id)
      .not("proof_path", "is", null)
      .range(from, from + 499);
    if (error) return response({ error: "تعذر تجهيز حذف إيصالات الدفع؛ لم يتم حذف الحساب." }, 500, corsOrigin);
    proofPaths.push(...(data ?? []).map((row) => row.proof_path).filter((path): path is string => !!path));
    if ((data ?? []).length < 500) break;
  }
  for (let i = 0; i < proofPaths.length; i += 100) {
    const { error } = await admin.storage.from("platform-subscription-proofs").remove(proofPaths.slice(i, i + 100));
    if (error) return response({ error: "تعذر حذف إيصالات الدفع؛ لم يتم حذف الحساب." }, 500, corsOrigin);
  }

  const { error: cleanupError } = await admin.rpc("delete_tenant_account_data", { p_user_id: userId });
  if (cleanupError) return response({ error: "تعذر حذف بيانات النشاط بالكامل؛ لم يتم حذف حساب الدخول. تواصل مع الإدارة للمساعدة." }, 500, corsOrigin);

  const { error: deleteUserError } = await admin.auth.admin.deleteUser(userId);
  if (deleteUserError) return response({ error: "تم حذف بيانات النشاط، لكن تعذر إغلاق حساب الدخول تلقائيًا. تواصل مع الإدارة فورًا." }, 500, corsOrigin);

  return response({ success: true }, 200, corsOrigin);
});
