import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, CheckCircle2, Loader2, Send } from "lucide-react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Field, Num } from "./common";
import { arabicError } from "@/lib/data";
import { skipReasonLabel, type FamilyBroadcastRecipient, type FamilyBroadcastSkipped } from "@/lib/family-broadcast";
import { familyBroadcastPreview, sendFamilyBroadcastBatch, startFamilyBroadcast } from "@/lib/family-broadcast.functions";

const MAX_LENGTH = 4000;
/** The queue sends 5 messages per call; pause between calls so the number is not flooded. */
const PAUSE_BETWEEN_BATCHES_MS = 900;

interface BroadcastPreview {
  recipients: FamilyBroadcastRecipient[];
  skipped: FamilyBroadcastSkipped[];
  duplicates: number;
  connected: boolean;
  connectionPhone: string;
  blockedReason: string;
}

interface BroadcastReport {
  accepted: number;
  failed: number;
  unknown: number;
  pending: number;
  done: boolean;
  stoppedReason: string;
  failures: Array<{ name: string; phone: string; error: string }>;
}

/** Writes one message and sends it to every customer of a family line through the app's WhatsApp queue. */
export function FamilyBroadcastDialog({
  open,
  onOpenChange,
  groupNumber,
  groupName,
}: {
  open: boolean;
  onOpenChange: (value: boolean) => void;
  groupNumber: string;
  groupName: string;
}) {
  const loadPreview = useServerFn(familyBroadcastPreview);
  const start = useServerFn(startFamilyBroadcast);
  const sendBatch = useServerFn(sendFamilyBroadcastBatch);
  const [phase, setPhase] = useState<"loading" | "ready" | "sending" | "done">("loading");
  const [preview, setPreview] = useState<BroadcastPreview | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [report, setReport] = useState<BroadcastReport | null>(null);
  const sending = phase === "sending";

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setPhase("loading");
    setPreview(null);
    setText("");
    setError("");
    setReport(null);
    loadPreview({ data: { groupNumber } })
      .then((result) => {
        if (!alive) return;
        setPreview(result as BroadcastPreview);
        setPhase("ready");
      })
      .catch((cause) => {
        if (!alive) return;
        setError(arabicError(cause));
        setPhase("ready");
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, groupNumber]);

  const recipients = preview?.recipients ?? [];
  const canSend = phase === "ready" && !error && recipients.length > 0 && !preview?.blockedReason && text.trim().length > 0;

  async function send() {
    setPhase("sending");
    setError("");
    setReport(null);
    let started = false;
    try {
      const queued = await start({ data: { groupNumber, text: text.trim() } });
      started = true;
      let current = (await sendBatch({ data: { actionId: queued.actionId } })) as BroadcastReport;
      setReport(current);
      let guard = Math.ceil(queued.count / 5) + 10;
      while (!current.done && !current.stoppedReason && guard > 0) {
        await new Promise((resolve) => setTimeout(resolve, PAUSE_BETWEEN_BATCHES_MS));
        current = (await sendBatch({ data: { actionId: queued.actionId } })) as BroadcastReport;
        setReport(current);
        guard -= 1;
      }
      setPhase("done");
    } catch (cause) {
      setError(arabicError(cause));
      setPhase(started ? "done" : "ready");
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (sending) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="nl-fast-entry-dialog">
        <DialogHeader>
          <DialogTitle>رسالة لكل عملاء الخط</DialogTitle>
        </DialogHeader>

        <div className="space-y-3">
          <div className="rounded-xl border px-3 py-2 text-sm">
            <p className="truncate font-semibold">{groupName || "بدون اسم"}</p>
            <Num className="text-xs text-muted-foreground">{groupNumber}</Num>
          </div>

          {phase === "loading" ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> جارٍ تحميل عملاء الخط...
            </p>
          ) : null}

          {preview?.blockedReason && phase !== "done" ? (
            <div className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive-soft px-3 py-2 text-sm text-destructive">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <div className="space-y-1">
                <p>{preview.blockedReason}</p>
                {!preview.connected ? (
                  <Link to="/settings" className="inline-block font-semibold underline" onClick={() => onOpenChange(false)}>
                    افتح الإعدادات لربط واتساب
                  </Link>
                ) : null}
              </div>
            </div>
          ) : null}

          {preview && !preview.blockedReason ? (
            <>
              <div className="flex items-center justify-between rounded-xl border px-3 py-2 text-sm">
                <span className="text-muted-foreground">سيصل إلى</span>
                <strong>
                  <Num>{recipients.length}</Num> عميل
                </strong>
              </div>
              {preview.connected && preview.connectionPhone ? (
                <p className="text-xs text-muted-foreground">
                  يُرسل من واتساب القسم: <Num>{preview.connectionPhone}</Num>
                </p>
              ) : null}
              <div className="max-h-40 space-y-1 overflow-y-auto rounded-xl border px-3 py-2">
                {recipients.map((recipient) => (
                  <div key={recipient.customerId} className="flex items-center justify-between gap-2 text-sm">
                    <span className="truncate">{recipient.name}</span>
                    <Num className="shrink-0 text-xs text-muted-foreground">{recipient.phone}</Num>
                  </div>
                ))}
              </div>
              {preview.skipped.length > 0 ? (
                <div className="space-y-1 rounded-xl border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning">
                  <p className="font-semibold">مستثنى من الإرسال ({preview.skipped.length}):</p>
                  {preview.skipped.map((row, index) => (
                    <p key={`${row.name}-${index}`} className="truncate">
                      {row.name} · {skipReasonLabel(row.reason)}
                    </p>
                  ))}
                </div>
              ) : null}
              {preview.duplicates > 0 ? (
                <p className="text-xs text-muted-foreground">
                  <Num>{preview.duplicates}</Num> خط بنفس رقم الواتساب؛ تُرسل رسالة واحدة لكل رقم.
                </p>
              ) : null}
            </>
          ) : null}

          {phase !== "done" ? (
            <Field label="نص الرسالة">
              <Textarea
                rows={4}
                maxLength={MAX_LENGTH}
                value={text}
                disabled={sending}
                onChange={(event) => setText(event.target.value)}
                placeholder="اكتب الرسالة التي ستصل لكل عملاء هذا الخط"
              />
              <span className="block text-end text-xs text-muted-foreground">
                <Num>{text.length}</Num> / <Num>{MAX_LENGTH}</Num>
              </span>
            </Field>
          ) : null}

          {report ? (
            <div className="space-y-1 rounded-xl border px-3 py-2 text-sm">
              <p className="flex items-center gap-1.5 font-semibold">
                {report.done ? <CheckCircle2 className="size-4 text-success" /> : <Loader2 className="size-4 animate-spin" />}
                {report.done ? "تقرير الإرسال" : "جارٍ الإرسال"}
              </p>
              <p>
                قُبلت <Num>{report.accepted}</Num> · فشلت <Num>{report.failed}</Num> · غير محسومة <Num>{report.unknown}</Num> · متبقية{" "}
                <Num>{report.pending}</Num>
              </p>
              {report.failures.length > 0 ? (
                <div className="max-h-32 space-y-1 overflow-y-auto text-xs text-destructive">
                  {report.failures.map((row) => (
                    <p key={row.phone} className="truncate">
                      {row.name} · <Num>{row.phone}</Num> — {row.error || "تعذر الإرسال"}
                    </p>
                  ))}
                </div>
              ) : null}
              {report.stoppedReason ? <p className="text-xs text-destructive">توقف الإرسال: {report.stoppedReason}</p> : null}
              {report.done ? <p className="text-xs text-muted-foreground">قبول الرسالة لا يثبت وصولها.</p> : null}
            </div>
          ) : null}

          {error ? <p className="text-sm text-destructive">{error}</p> : null}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" disabled={sending} onClick={() => onOpenChange(false)}>
            {phase === "done" ? "إغلاق" : "إلغاء"}
          </Button>
          {phase !== "done" ? (
            <Button type="button" variant="whatsapp" disabled={!canSend || sending} onClick={() => void send()}>
              {sending ? <Loader2 className="animate-spin" /> : <Send />} إرسال للجميع
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
