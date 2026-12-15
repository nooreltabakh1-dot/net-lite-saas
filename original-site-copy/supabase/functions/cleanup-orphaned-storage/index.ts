import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://net.lite1.workers.dev",
  "http://localhost:3000",
]);
const BUCKETS = ["invoice-images", "platform-subscription-proofs"] as const;
const PAGE_SIZE = 100;
const MAX_SCAN_OBJECTS = 20_000;
const MAX_DELETE_PER_BUCKET = 100;
const MIN_FILE_AGE_MS = 24 * 60 * 60 * 1000;

type Bucket = (typeof BUCKETS)[number];
type StorageObject = { name: string; id: string | null; created_at?: string | null };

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

async function readAllReferencedPaths(
  admin: ReturnType<typeof createClient>,
  table: string,
  column: string,
  bucket?: Bucket,
): Promise<Set<string>> {
  const paths = new Set<string>();
  for (let offset = 0; ; offset += 1000) {
    let query = admin.from(table).select(column);
    if (bucket) query = query.eq("bucket_id", bucket);
    const { data, error } = await query.not(column, "is", null).range(offset, offset + 999);
    if (error) throw new Error(`تعذر قراءة مراجع الملفات من ${table}: ${error.message}`);
    for (const row of (data ?? []) as Array<Record<string, unknown>>) {
      const value = row[column];
      if (typeof value === "string" && value.length > 0) paths.add(value);
    }
    if (!data || data.length < 1000) break;
  }
  return paths;
}

async function listBucketObjects(admin: ReturnType<typeof createClient>, bucket: Bucket) {
  const objects: Array<{ path: string; createdAt: string | null }> = [];
  const prefixes = [""];
  while (prefixes.length) {
    const prefix = prefixes.pop()!;
    let cursor: string | undefined;
    do {
      const { data, error } = await admin.storage.from(bucket).listV2({
        prefix,
        limit: PAGE_SIZE,
        ...(cursor ? { cursor } : {}),
      });
      if (error) throw new Error(`تعذر جرد ملفات ${bucket}: ${error.message}`);
      for (const folder of data?.folders ?? []) {
        const folderKey = typeof folder.key === "string" ? folder.key : "";
        const folderPrefix = folderKey.startsWith(prefix) && folderKey.endsWith("/")
          ? folderKey
          : `${prefix}${folder.name}/`;
        if (folderPrefix.startsWith(prefix) && folderPrefix !== prefix) prefixes.push(folderPrefix);
      }
      for (const object of data?.objects ?? []) {
        const path = typeof object.name === "string" && object.name.startsWith(prefix)
          ? object.name
          : `${prefix}${object.name}`;
        objects.push({
          path,
          createdAt: typeof object.created_at === "string" ? object.created_at : null,
        });
        if (objects.length > MAX_SCAN_OBJECTS) {
          throw new Error(`عدد ملفات ${bucket} تجاوز حد الجرد الآمن؛ لم يتم حذف أي ملف.`);
        }
      }
      cursor = data?.hasNext ? data.nextCursor ?? undefined : undefined;
    } while (cursor);
  }
  return objects;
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

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\\s+/i, "");
  if (!token) return json({ error: "يجب تسجيل الدخول أولاً." }, 401, corsOrigin);

  let confirmDelete = false;
  try {
    const declaredLength = Number(req.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > 4096) {
      return json({ error: "حجم الطلب أكبر من المسموح." }, 413, corsOrigin);
    }
    const reader = req.body?.getReader();
    if (!reader) return json({ error: "الطلب غير صحيح." }, 400, corsOrigin);
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > 4096) {
        await reader.cancel();
        return json({ error: "حجم الطلب أكبر من المسموح." }, 413, corsOrigin);
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const body: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ error: "الطلب غير صحيح." }, 400, corsOrigin);
    }
    const confirmation = (body as { confirmation?: unknown }).confirmation;
    confirmDelete = confirmation === "DELETE_ORPHANED_STORAGE";
  } catch {
    return json({ error: "الطلب غير صحيح." }, 400, corsOrigin);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const publishableKey = readConfiguredKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
  const secretKey = readConfiguredKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !publishableKey || !secretKey) {
    return json({ error: "إعدادات الخادم غير مكتملة." }, 500, corsOrigin);
  }

  const userClient = createClient(supabaseUrl, publishableKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: authData, error: authError } = await userClient.auth.getUser(token);
  if (authError || !authData.user) return json({ error: "جلسة الدخول غير صالحة." }, 401, corsOrigin);
  const { data: ownerRole, error: roleError } = await admin.from("user_roles")
    .select("role").eq("user_id", authData.user.id).eq("role", "owner").maybeSingle();
  if (roleError) return json({ error: "تعذر التحقق من صلاحيات الحساب." }, 500, corsOrigin);
  if (!ownerRole) return json({ error: "هذه العملية متاحة لمالك المنصة فقط." }, 403, corsOrigin);

  const { data: claims, error: claimsError } = await userClient.auth.getClaims(token);
  if (claimsError || claims?.claims?.aal !== "aal2") {
    return json({ error: "يجب إكمال التحقق الإضافي بحساب مالك المنصة أولًا." }, 403, corsOrigin);
  }
  const { data: ownerVerified, error: ownerError } = await userClient.rpc("is_owner");
  if (ownerError || ownerVerified !== true) {
    return json({ error: "يجب التحقق باستخدام تطبيق المصادقة الخاص بمالك المنصة." }, 403, corsOrigin);
  }

  const results: Array<{
    bucket: Bucket;
    scanned: number;
    orphanCandidates: number;
    deleted: number;
    sample: string[];
  }> = [];
  try {
    for (const bucket of BUCKETS) {
      const [objects, primaryRefs, deletionRefs, invoiceQueueRefs] = await Promise.all([
        listBucketObjects(admin, bucket),
        readAllReferencedPaths(
          admin,
          bucket === "invoice-images" ? "invoices" : "platform_subscription_requests",
          bucket === "invoice-images" ? "image_path" : "proof_path",
        ),
        readAllReferencedPaths(admin, "tenant_account_deletion_storage_items", "object_path", bucket),
        bucket === "invoice-images"
          ? readAllReferencedPaths(admin, "invoice_image_cleanup_queue", "path")
          : Promise.resolve(new Set<string>()),
      ]);
      const referenced = new Set([...primaryRefs, ...deletionRefs, ...invoiceQueueRefs]);
      const cutoff = Date.now() - MIN_FILE_AGE_MS;
      const candidates = objects.filter((object) => {
        const createdAt = object.createdAt ? Date.parse(object.createdAt) : NaN;
        return !referenced.has(object.path) && Number.isFinite(createdAt) && createdAt < cutoff;
      });
      let deleted = 0;
      if (confirmDelete && candidates.length) {
        const batch = candidates.slice(0, MAX_DELETE_PER_BUCKET).map((item) => item.path);
        const { error } = await admin.storage.from(bucket).remove(batch);
        if (error) throw new Error(`تعذر حذف ملفات غير مرتبطة من ${bucket}: ${error.message}`);
        deleted = batch.length;
      }
      results.push({
        bucket,
        scanned: objects.length,
        orphanCandidates: candidates.length,
        deleted,
        sample: candidates.slice(0, 10).map((item) => item.path),
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "حدث خطأ غير معروف أثناء جرد التخزين.";
    return json({ error: message, results }, 500, corsOrigin);
  }

  return json({
    mode: confirmDelete ? "delete" : "dry-run",
    minimumFileAgeHours: 24,
    maxDeletedPerBucket: MAX_DELETE_PER_BUCKET,
    results,
    message: confirmDelete
      ? "تم حذف الدفعة الآمنة فقط. أعد الاستدعاء عند الحاجة لمعالجة دفعات أخرى."
      : "هذه معاينة فقط؛ لم يتم حذف أي ملف. أرسل confirmation بقيمة DELETE_ORPHANED_STORAGE بعد مراجعة القائمة لتنفيذ الحذف.",
  }, 200, corsOrigin);
});
