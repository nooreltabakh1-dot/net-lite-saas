import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Loader2, RotateCcw, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { arabicError } from "@/lib/data";
import {
  platformRestoreHistory,
  previewPlatformRestore,
  runPlatformRestore,
} from "@/lib/platform-restore.functions";
import { MAX_RESTORE_BYTES, RESTORE_CONFIRM_WORD } from "@/lib/platform-restore.constants";
import type { RestorePreview, RestoreResult } from "@/lib/platform-restore.server";

const MAX_BYTES = MAX_RESTORE_BYTES;

function sizeLabel(bytes: number) {
  return (Math.round(bytes / 1024 / 102.4) / 10).toLocaleString("ar-EG") + " ميجا";
}

function dateLabel(value: string | null | undefined) {
  if (!value) return "مش مذكور";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "مش مذكور" : date.toLocaleString("ar-EG");
}

/** Reads the picked file, unpacking the .json.gz the download button produces. */
async function readBackupFile(file: File): Promise<unknown> {
  const isGzip = file.name.toLowerCase().endsWith(".gz") || file.type === "application/gzip";
  let text: string;
  if (isGzip) {
    if (!("DecompressionStream" in window)) throw new Error("المتصفح ده مش بيفك الضغط. فك الملف الأول وارفع الـ JSON.");
    const stream = file.stream().pipeThrough(new DecompressionStream("gzip"));
    text = await new Response(stream).text();
  } else {
    text = await file.text();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("الملف مش JSON سليم");
  }
  const candidate = parsed as { meta?: { format?: string } };
  if (!candidate || typeof candidate !== "object" || candidate.meta?.format !== "net-lite-platform-backup") {
    throw new Error("الملف ده مش نسخة كاملة من نت لايت");
  }
  return parsed;
}

export function PlatformRestorePanel() {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [payload, setPayload] = useState<unknown>(null);
  const [preview, setPreview] = useState<RestorePreview | null>(null);
  const [bytes, setBytes] = useState(0);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<RestoreResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const history = useQuery({
    queryKey: ["platform-restore-history"],
    queryFn: () => platformRestoreHistory(),
    staleTime: 30_000,
  });

  const reset = useCallback(() => {
    setPayload(null);
    setPreview(null);
    setBytes(0);
    setConfirm("");
    setResult(null);
    setError(null);
    if (inputRef.current) inputRef.current.value = "";
  }, []);

  useEffect(() => {
    if (!result) return;
    void queryClient.invalidateQueries({ queryKey: ["platform-restore-history"] });
  }, [result, queryClient]);

  async function onFile(file: File) {
    setError(null);
    setResult(null);
    setPreview(null);
    setPayload(null);
    setConfirm("");
    if (file.size > MAX_BYTES * 1.4) {
      setError("حجم الملف " + sizeLabel(file.size) + " أكبر من الحد المسموح (" + sizeLabel(MAX_BYTES) + " بعد فك الضغط).");
      return;
    }
    setBusy(true);
    try {
      const parsed = await readBackupFile(file);
      const response = await previewPlatformRestore({ data: { payload: parsed } });
      setPayload(parsed);
      setPreview(response.preview);
      setBytes(response.bytes);
    } catch (e) {
      setError(arabicError(e));
    } finally {
      setBusy(false);
    }
  }

  async function onRestore() {
    if (!payload || !preview) return;
    setBusy(true);
    setError(null);
    try {
      const response = await runPlatformRestore({ data: { payload, confirm } });
      setResult(response);
      setPreview(null);
      setPayload(null);
      setConfirm("");
      if (inputRef.current) inputRef.current.value = "";
      toast.success("تم الرفع: " + response.rows + " صف");
      await queryClient.invalidateQueries();
    } catch (e) {
      setError(arabicError(e));
      void queryClient.invalidateQueries({ queryKey: ["platform-restore-history"] });
    } finally {
      setBusy(false);
    }
  }

  const ready = Boolean(preview) && confirm.trim() === RESTORE_CONFIRM_WORD && !busy;

  return (
    <div className="space-y-3 rounded-xl border p-3">
      <div className="flex items-center gap-2">
        <Upload className="size-4" />
        <p className="font-semibold">ارفع نسخة (استرجاع كامل)</p>
      </div>
      <p className="text-sm text-muted-foreground">
        يرجّع كل بيانات الموقع من ملف نسخة نزّلته من هنا. قبل أي تنفيذ بياخد نسخة أمان من الحالة الحالية،
        والرفع كله بيحصل مرة واحدة: يا كله يرجع يا مفيش حاجة تتغير.
      </p>

      <input
        ref={inputRef}
        type="file"
        accept=".json,.gz,application/json,application/gzip"
        disabled={busy}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void onFile(file);
        }}
        className="flex h-11 w-full rounded-xl border border-input bg-card px-3 py-1 text-base shadow-sm file:me-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1 file:text-sm file:font-medium file:text-foreground md:text-sm"
      />

      {busy && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> شغال...</p>}

      {error && (
        <p role="alert" className="flex items-start gap-2 rounded-lg bg-destructive/10 p-2 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {error}
        </p>
      )}

      {preview && !result && (
        <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
          <p className="font-semibold">الملف سليم — دي محتوياته قبل أي تنفيذ:</p>
          <p className="text-sm">تاريخ النسخة: {dateLabel(preview.exported_at)} · الحجم {sizeLabel(bytes)}</p>
          <ul className="grid grid-cols-2 gap-1 text-sm">
            <li>الأنشطة: {preview.tenants}</li>
            <li>العملاء: {preview.customers}</li>
            <li>الخطوط: {preview.lines}</li>
            <li>الفواتير: {preview.invoices}</li>
            <li>الباقات: {preview.packages}</li>
            <li>المجموعات: {preview.family_groups}</li>
            <li>حسابات التجار: {preview.accounts}</li>
            <li>إجمالي الصفوف: {preview.total_rows}</li>
          </ul>
          <p className="text-xs text-muted-foreground">
            اللي مش هيرجع من الملف: حسابات الدخول (الباسوردات)، توكنات روابط الأسعار، وتوكنات أجهزة الإشعارات —
            دي بتتعمل من جديد بعد الرفع.
          </p>
          <div className="space-y-1">
            <label className="text-sm font-medium" htmlFor="restore-confirm">
              اكتب كلمة «{RESTORE_CONFIRM_WORD}» عشان تبدأ
            </label>
            <Input
              id="restore-confirm"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              disabled={busy}
              placeholder={RESTORE_CONFIRM_WORD}
            />
          </div>
          <div className="flex gap-2">
            <Button className="flex-1" variant="destructive" disabled={!ready} onClick={() => void onRestore()}>
              {busy ? <Loader2 className="animate-spin" /> : <RotateCcw />} ارفع النسخة
            </Button>
            <Button variant="outline" disabled={busy} onClick={reset}>إلغاء</Button>
          </div>
        </div>
      )}

      {result && (
        <div className="space-y-2 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-emerald-950">
          <p className="flex items-center gap-2 font-semibold"><CheckCircle2 className="size-4" /> تم الرفع بالكامل</p>
          <p className="text-sm">
            {result.rows} صف من {Object.keys(result.tables).length} جدول · نسخة الأمان محفوظة ({dateLabel(result.exported_at)}).
          </p>
          <div className="max-h-52 overflow-auto rounded border bg-white/70">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-muted-foreground"><th className="p-1 text-start">النشاط</th><th className="p-1">عملاء</th><th className="p-1">خطوط</th><th className="p-1">فواتير</th></tr>
              </thead>
              <tbody>
                {result.tenants.map((tenant) => (
                  <tr key={tenant.name} className="border-t">
                    <td className="p-1">{tenant.name}</td>
                    <td className="p-1 text-center">{tenant.customers}</td>
                    <td className="p-1 text-center">{tenant.lines}</td>
                    <td className="p-1 text-center">{tenant.invoices}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="text-xs">
            <p className="font-semibold">محتاج خطوة يدوية:</p>
            <ul className="list-inside list-disc">
              <li>
                حسابات الدخول بتتعمل من جديد (إعادة تعيين كلمة المرور).
                {result.placeholder_logins > 0 && " اتعمل " + result.placeholder_logins + " حساب مؤقت للبيانات اللي كانت بتشاور على حساب مش موجود."}
              </li>
              <li>روابط أسعار التجار القديمة اتلغت — لازم إصدار روابط جديدة.</li>
              <li>أجهزة الإشعارات محتاجة تسجيل من جديد.</li>
            </ul>
            {result.cleared_tables.length > 0 && (
              <p className="mt-1">اتمسحت معاها جداول تابعة: {result.cleared_tables.join("، ")}.</p>
            )}
          </div>
        </div>
      )}

      <div className="border-t pt-2 text-xs text-muted-foreground">
        <p className="font-semibold">آخر المحاولات</p>
        {history.data?.attempts.length ? (
          <ul className="space-y-1">
            {history.data.attempts.map((attempt) => (
              <li key={attempt.id}>
                {dateLabel(attempt.started_at)} —{" "}
                {attempt.status === "success"
                  ? "نجح (" + (attempt.restored_rows ?? 0) + " صف)"
                  : "فشل" + (attempt.error ? ": " + attempt.error : "")}
              </li>
            ))}
          </ul>
        ) : (
          <p>لسه مفيش محاولات.</p>
        )}
        {history.data?.snapshots.length ? (
          <p className="mt-1">نسخ أمان محفوظة: {history.data.snapshots.length} (آخرها {dateLabel(history.data.snapshots[0].created_at)})</p>
        ) : null}
      </div>
    </div>
  );
}
