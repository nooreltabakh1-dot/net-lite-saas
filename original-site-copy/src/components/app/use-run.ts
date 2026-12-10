import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { arabicError, refreshData } from "@/lib/data";

/** Runs an async action with a busy flag, success/error toasts and data refresh. */
export function useRun() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  async function run<T>(fn: () => Promise<T>, success?: string, keys?: string[]): Promise<T | undefined> {
    setBusy(true);
    try {
      const r = await fn();
      const queuedOffline = !!r && typeof r === "object" && "queuedOffline" in r && (r as { queuedOffline?: boolean }).queuedOffline;
      if (queuedOffline) toast.info("تم حفظ العملية مشفّرة على هذا الجهاز، وستُرسل للخادم عند عودة الإنترنت.");
      else if (success) toast.success(success);
      await refreshData(qc, keys);
      // void actions resolve to `true` so callers can tell success from failure (undefined)
      return (r === undefined ? true : r) as T;
    } catch (e) {
      toast.error(arabicError(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  return { run, busy };
}
