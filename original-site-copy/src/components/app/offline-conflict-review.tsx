import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { resolveOfflineCustomerScope, readOfflineCustomerMutations, removeOfflineMutation, type OfflineCustomerMutationRecord, type OfflineCustomerScope } from "@/lib/offline-customer-cache";

type ConflictItem = OfflineCustomerMutationRecord & { payload: Record<string, unknown> };

const KIND_LABELS: Record<ConflictItem["kind"], string> = {
  update: "تعديل بيانات عميل",
  archive: "أرشفة عميل",
  restore: "استرجاع عميل",
  delete: "حذف عميل",
};

/** Shows only operations explicitly marked as conflicts; no automatic overwrite is offered. */
export function OfflineConflictReview() {
  const [scope, setScope] = useState<OfflineCustomerScope | null>(null);
  const [items, setItems] = useState<ConflictItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const resolved = scope ?? await resolveOfflineCustomerScope();
      if (!resolved) return;
      setScope(resolved);
      const queue = await readOfflineCustomerMutations(resolved);
      setItems(queue.filter((item) => item.state === "conflict"));
    } catch (error) {
      console.warn("Could not load offline conflict review", error);
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    void refresh();
    const onUnlocked = () => { void refresh(); };
    const onOnline = () => { void refresh(); };
    window.addEventListener("nl:offline-unlocked", onUnlocked);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("nl:offline-unlocked", onUnlocked);
      window.removeEventListener("online", onOnline);
    };
  }, [refresh]);

  async function discard(item: ConflictItem) {
    const confirmed = window.confirm("سيتم حذف التعديل المحلي المعلّق لهذا العميل. لن يتم تغيير بيانات الخادم. هل تريد المتابعة؟");
    if (!confirmed) return;
    setBusyId(item.id);
    try {
      await removeOfflineMutation(item.id);
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      toast.success("تم إلغاء العملية المحلية المتعارضة. بيانات الخادم لم تتغير.");
    } catch {
      toast.error("تعذر إلغاء العملية المحلية. حاول مرة أخرى.");
    } finally {
      setBusyId(null);
    }
  }

  if (loading || items.length === 0) return null;

  return (
    <section className="mb-4 rounded-2xl border border-amber-500/40 bg-amber-500/5 p-4" dir="rtl" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold">عمليات تحتاج مراجعتك ({items.length})</h2>
        <Button size="sm" variant="outline" onClick={() => void refresh()}>تحديث</Button>
      </div>
      <p className="mt-2 text-xs leading-6 text-muted-foreground">
        لم نطبّق هذه العمليات لأن بيانات العميل على الخادم تغيّرت بعد حفظها محليًا. لم نستبدل بيانات الخادم تلقائيًا.
      </p>
      <div className="mt-3 space-y-2">
        {items.map((item) => (
          <div key={item.id} className="rounded-xl border bg-background p-3">
            <div className="text-sm font-semibold">{KIND_LABELS[item.kind]}</div>
            <div className="mt-1 break-all text-[11px] text-muted-foreground">معرّف العميل: {item.customerId}</div>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{item.conflictReason || "تعارض في آخر تعديل محفوظ على الخادم."}</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button size="sm" variant="destructive" disabled={busyId === item.id} onClick={() => void discard(item)}>
                {busyId === item.id ? "جارٍ الإلغاء..." : "إلغاء التعديل المحلي"}
              </Button>
              <span className="text-[11px] text-muted-foreground">يمكنك مراجعة بيانات العميل على الخادم قبل إجراء تعديل جديد.</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
