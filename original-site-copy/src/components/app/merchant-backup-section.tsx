import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { arabicError } from "@/lib/data";
import { formatDateTime } from "@/lib/rules";
import { backupFileName, buildBackupPdf } from "@/lib/backup-pdf";
import { formatRemaining, remainingMs, serverClockOffsetMs } from "@/lib/backup-window";

type BackupStatus = {
  lastBackupAt: string | null;
  nextAvailableAt: string | null;
  serverNow: string | null;
};

type ClaimResult = {
  granted: boolean;
  previousLastBackupAt: string | null;
  lastBackupAt: string | null;
  nextAvailableAt: string | null;
  serverNow: string | null;
};

function pickRow(payload: unknown): any {
  if (Array.isArray(payload)) return payload[0] ?? {};
  return payload ?? {};
}

async function fetchAll(table: "customers" | "subscriptions" | "invoices" | "packages" | "family_groups"): Promise<any[]> {
  const rows: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select("*").range(from, from + 999);
    if (error) throw new Error(arabicError(error));
    rows.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  return rows;
}

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// The Android WebView cannot download a blob URL: link.click() succeeds silently
// and no file is written. When the app exposes its file writer, the page hands it
// the PDF and waits for the real result, so a failed save can give the 24-hour
// window back instead of counting as a successful backup.
type BackupFileWriter = {
  saveBackupFile?: (base64: string, fileName: string) => boolean | Promise<boolean>;
  beginBackupFile?: (fileName: string) => boolean | Promise<boolean>;
  appendBackupChunk?: (base64Chunk: string) => boolean | Promise<boolean>;
  endBackupFile?: () => boolean | Promise<boolean>;
};

function appFileWriter(): BackupFileWriter | null {
  const holder = window as unknown as { NetLiteApp?: BackupFileWriter };
  return holder.NetLiteApp ?? null;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("تعذر قراءة ملف النسخة الاحتياطية."));
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

// The base64 string of a real backup is too big to hand to the app in one call,
// so the app can take it in pieces: begin, append, append, ..., end. Each call
// has to answer true, and only the final true means the file is on the device.
const CHUNK_CHARS = 512 * 1024;

// Returns true only when the file really reached the device.
async function deliverBackupFile(blob: Blob, fileName: string): Promise<boolean> {
  const writer = appFileWriter();
  const chunked = Boolean(writer?.beginBackupFile && writer?.appendBackupChunk && writer?.endBackupFile);
  if (writer && chunked) {
    const base64 = await blobToBase64(blob);
    const started = await writer.beginBackupFile!(fileName);
    if (started !== true) return false;
    for (let at = 0; at < base64.length; at += CHUNK_CHARS) {
      const appended = await writer.appendBackupChunk!(base64.slice(at, at + CHUNK_CHARS));
      if (appended !== true) return false;
    }
    const finished = await writer.endBackupFile!();
    return finished === true;
  }
  if (writer?.saveBackupFile) {
    const base64 = await blobToBase64(blob);
    const saved = await writer.saveBackupFile(base64, fileName);
    return saved === true;
  }
  saveBlob(blob, fileName);
  return true;
}

export function MerchantBackupSection() {
  const qc = useQueryClient();
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "error" | "info"; text: string } | null>(null);
  const reopened = useRef(false);

  const status = useQuery({
    queryKey: ["merchant-backup-status"],
    queryFn: async (): Promise<BackupStatus> => {
      const { data, error } = await (supabase as any).rpc("merchant_backup_status");
      if (error) throw new Error(arabicError(error));
      const row = pickRow(data);
      return {
        lastBackupAt: row.last_backup_at ?? null,
        nextAvailableAt: row.next_available_at ?? null,
        serverNow: row.server_now ?? null,
      };
    },
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: true,
  });

  const offset = useMemo(
    () => serverClockOffsetMs(status.data?.serverNow, Date.now()),
    [status.data?.serverNow],
  );
  const remaining = remainingMs(status.data?.nextAvailableAt, offset, now);
  const locked = remaining > 0;

  // Tick only while a window is closed, so an idle settings page stays quiet.
  useEffect(() => {
    if (!locked) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [locked]);

  // When the countdown reaches zero the button re-enables by itself; one refresh
  // confirms with the server that the window is really open.
  useEffect(() => {
    if (locked) {
      reopened.current = false;
      return;
    }
    if (!status.data?.nextAvailableAt || reopened.current) return;
    reopened.current = true;
    void qc.invalidateQueries({ queryKey: ["merchant-backup-status"] });
  }, [locked, status.data?.nextAvailableAt, qc]);

  const createBackup = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    let claim: ClaimResult | null = null;
    try {
      const { data, error } = await (supabase as any).rpc("claim_merchant_backup");
      if (error) throw new Error(arabicError(error));
      const row = pickRow(data);
      claim = {
        granted: row.granted === true,
        previousLastBackupAt: row.previous_last_backup_at ?? null,
        lastBackupAt: row.last_backup_at ?? null,
        nextAvailableAt: row.next_available_at ?? null,
        serverNow: row.server_now ?? null,
      };

      if (!claim.granted) {
        qc.setQueryData<BackupStatus>(["merchant-backup-status"], {
          lastBackupAt: claim.lastBackupAt,
          nextAvailableAt: claim.nextAvailableAt,
          serverNow: claim.serverNow,
        });
        setNow(Date.now());
        const nextText = claim.nextAvailableAt ? formatDateTime(claim.nextAvailableAt) : "";
        setMessage({
          tone: "info",
          text: nextText
            ? `النسخة الاحتياطية اتسجلت قبل كده. النسخة الجاية متاحة ${nextText}.`
            : "النسخة الاحتياطية اتسجلت قبل كده في آخر 24 ساعة.",
        });
        return;
      }

      qc.setQueryData<BackupStatus>(["merchant-backup-status"], {
        lastBackupAt: claim.lastBackupAt,
        nextAvailableAt: claim.nextAvailableAt,
        serverNow: claim.serverNow,
      });
      setNow(Date.now());

      const [customers, subscriptions, invoices, packages, familyGroups, settings] = await Promise.all([
        fetchAll("customers"),
        fetchAll("subscriptions"),
        fetchAll("invoices"),
        fetchAll("packages"),
        fetchAll("family_groups"),
        supabase.from("tenant_settings").select("business_name, business_phone, payment_numbers").maybeSingle(),
      ]);

      if (settings.error) throw new Error(arabicError(settings.error));
      const businessName = settings.data?.business_name || "نشاطي";

      // Archived customers are out of the backup: their card is not drawn, and their
      // lines and invoices are dropped with them so the counts at the top of the file
      // match what the file actually shows. The rows themselves are not touched - they
      // stay in the database exactly as they are.
      const keptCustomers = customers.filter((row) => row.status !== "archived");
      const keptIds = new Set(keptCustomers.map((row) => String(row.id)));
      const keptLines = subscriptions.filter((row) => keptIds.has(String(row.customer_id)));
      const keptInvoices = invoices.filter((row) => keptIds.has(String(row.customer_id)));

      const generatedAt = new Date();
      const blob = await buildBackupPdf({
        title: "النسخة الاحتياطية لبيانات النشاط",
        businessName,
        businessPhone: String(settings.data?.business_phone ?? ""),
        paymentNumbers: String(settings.data?.payment_numbers ?? ""),
        generatedAt,
        customers: keptCustomers,
        lines: keptLines,
        invoices: keptInvoices,
        packages,
        familyLines: familyGroups,
        footer: "تم إنشاء الملف على جهازك من Net Lite. احتفظ بيه في مكان آمن لاحتوائه على بيانات العملاء.",
      });
      if (!blob.size) throw new Error("تعذر إنشاء ملف PDF فارغ. حاول مرة أخرى.");
      const fileName = backupFileName(generatedAt);
      console.info(`[backup] ${fileName} · ${Math.round(blob.size / 1024)} KB`);
      const written = await deliverBackupFile(blob, fileName);
      if (!written) throw new Error("التطبيق ما قدرش يحفظ الملف على جهازك.");

      setMessage({
        tone: "success",
        text: "تم تنزيل النسخة الاحتياطية على جهازك. النسخة الجاية متاحة بعد 24 ساعة.",
      });
    } catch (error) {
      // The slot was taken but no PDF reached the device: give the window back so
      // a failed attempt is not recorded as a successful backup.
      if (claim?.granted && claim.lastBackupAt) {
        try {
          await (supabase as any).rpc("release_merchant_backup", {
            p_claimed_at: claim.lastBackupAt,
            p_previous_last_backup_at: claim.previousLastBackupAt,
          });
        } catch {
          /* keep the original failure visible */
        }
        void qc.invalidateQueries({ queryKey: ["merchant-backup-status"] });
        setMessage({
          tone: "error",
          text: `${arabicError(error)} لم تُسجل النسخة، والوقت متاح لك تاني.`,
        });
        toast.error(arabicError(error));
        return;
      }
      const text = arabicError(error);
      setMessage({ tone: "error", text });
      toast.error(text);
    } finally {
      setBusy(false);
    }
  }, [busy, qc]);

  const lastBackupText = status.isLoading
    ? "جارٍ التحميل..."
    : status.data?.lastBackupAt
      ? formatDateTime(status.data.lastBackupAt)
      : "لسه ما عملتش نسخة";

  return (
    <div className="space-y-4">
      <p className="text-sm leading-6 text-muted-foreground">
        خد نسخة من بيانات نشاطك على جهازك: العملاء والخطوط والفواتير والباقات وخطوط العائلة.
        الملف بيتولد على جهازك ومش بيترفع على السيرفر. نسخة واحدة كل 24 ساعة.
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border bg-muted/30 p-3">
          <span className="text-xs text-muted-foreground">آخر نسخة احتياطية</span>
          <p className="mt-1 text-sm font-semibold" dir="auto">
            <span dir="ltr">{lastBackupText}</span>
          </p>
        </div>
        <div className="rounded-xl border bg-muted/30 p-3">
          <span className="text-xs text-muted-foreground">النسخة الجاية</span>
          <p className="mt-1 text-sm font-semibold">
            {status.isLoading
              ? "جارٍ التحميل..."
              : locked
                ? <>متاحة بعد <span dir="ltr">{formatRemaining(remaining)}</span></>
                : "متاحة الآن"}
          </p>
          {locked && status.data?.nextAvailableAt && (
            <p className="mt-1 text-xs text-muted-foreground" dir="auto">
              الموعد: <span dir="ltr">{formatDateTime(status.data.nextAvailableAt)}</span>
            </p>
          )}
        </div>
      </div>

      {status.isError && (
        <div className="space-y-2 rounded-lg border border-destructive/30 p-3 text-sm text-destructive">
          <p>{arabicError(status.error)}</p>
          <Button type="button" variant="outline" onClick={() => void status.refetch()}>
            إعادة المحاولة
          </Button>
        </div>
      )}

      <Button type="button" className="w-full sm:w-auto" onClick={() => void createBackup()} disabled={busy || locked || status.isLoading}>
        {busy ? <Loader2 className="animate-spin" /> : <Download />}
        {busy ? "جارٍ تجهيز النسخة..." : "إنشاء نسخة احتياطية الآن"}
      </Button>

      {message && (
        <p
          role="status"
          className={
            message.tone === "success"
              ? "text-sm font-medium text-success"
              : message.tone === "error"
                ? "text-sm font-medium text-destructive"
                : "text-sm font-medium text-muted-foreground"
          }
        >
          {message.text}
        </p>
      )}
    </div>
  );
}
