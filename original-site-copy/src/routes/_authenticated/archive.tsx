import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArchiveRestore, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorBox, PageHeader, SectionLoadingSkeleton, SearchBox } from "@/components/app/common";
import { CustomerCard } from "@/components/app/customer-card";
import { ConfirmDialog } from "@/components/app/confirm";
import { useRun } from "@/components/app/use-run";
import { usePaymentMap } from "@/components/app/use-payment-map";
import { ScrollSentinel } from "@/components/app/show-more";
import { appendUniqueArchivedRows, archivedCustomerPageQuery, type ArchivedCustomerListItem } from "@/lib/data";
import { deleteCustomer, restoreCustomer } from "@/lib/actions";

export const Route = createFileRoute("/_authenticated/archive")({
  head: () => ({ meta: [{ title: "الأرشيف | Net Lite" }, { name: "description", content: "الأرشيف وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "الأرشيف | Net Lite" }, { property: "og:description", content: "الأرشيف وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: ArchivePage,
});

function archiveRetentionLabel(archivedAt: string | null) {
  if (!archivedAt) return "مدة الاحتفاظ 10 أيام من تاريخ الأرشفة";
  const expiresAt = Date.parse(archivedAt) + 10 * 24 * 60 * 60 * 1000;
  if (!Number.isFinite(expiresAt)) return "مدة الاحتفاظ 10 أيام من تاريخ الأرشفة";
  const daysLeft = Math.ceil((expiresAt - Date.now()) / (24 * 60 * 60 * 1000));
  if (daysLeft <= 0) return "انتهت مدة الاحتفاظ، وسيتم الحذف تلقائيًا خلال 15 دقيقة";
  return `متبقي ${daysLeft} ${daysLeft === 1 ? "يوم" : "أيام"} قبل الحذف التلقائي`;
}

function ArchivePage() {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [cursor, setCursor] = useState<{ created_at: string; customer_id: string } | null>(null);
  const [loadedRows, setLoadedRows] = useState<ArchivedCustomerListItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [del, setDel] = useState<Pick<ArchivedCustomerListItem, "id" | "name"> | null>(null);
  const { run, busy } = useRun();
  useEffect(() => { const handle = window.setTimeout(() => setDebouncedSearch(search), 250); return () => window.clearTimeout(handle); }, [search]);
  useEffect(() => { setCursor(null); setLoadedRows([]); setHasMore(false); }, [debouncedSearch]);
  const q = useQuery(archivedCustomerPageQuery({ search: debouncedSearch, cursor, pageSize: 40 }));
  useEffect(() => {
    if (!q.data) return;
    setLoadedRows(current => cursor ? appendUniqueArchivedRows(current, q.data.rows) : q.data.rows);
    setHasMore(q.data.has_more);
  }, [q.data, cursor]);
  const loadMore = () => {
    const last = loadedRows[loadedRows.length - 1];
    if (!last || !hasMore || q.isFetching) return;
    setCursor({ created_at: last.created_at, customer_id: last.id });
  };
  const { paymentState: pay, error: paymentError } = usePaymentMap(loadedRows.map(customer => customer.id));

  return (
    <div>
      <PageHeader title="الأرشيف" subtitle={`${q.data?.archived_count ?? 0} عميل مؤرشف · لا تصدر لهم فواتير جديدة`} />
      <SearchBox value={search} onChange={setSearch} />
      <div className="mt-3">
        {q.isLoading ? (
          <SectionLoadingSkeleton rows={4} />
        ) : q.error ? (
          <ErrorBox error={q.error} onRetry={() => q.refetch()} />
        ) : loadedRows.length === 0 ? (
          <EmptyState title="الأرشيف فارغ" />
        ) : (
          <div className="space-y-3">
          {paymentError ? <p className="text-xs text-destructive">تعذر تحميل حالة السداد لهذه القائمة.</p> : null}
          <div className="grid gap-3 md:grid-cols-2">
            {loadedRows.map((c) => (
              <div key={c.id} className="space-y-2">
                <p className="text-xs text-muted-foreground">{archiveRetentionLabel(c.archived_at)}</p>
                <CustomerCard
                  c={c}
                  payment={pay(c.id) === "paid" ? undefined : pay(c.id)}
                  footer={
                    <div className="grid grid-cols-2 gap-2">
                      <Button variant="whatsapp-outline" disabled={busy} onClick={() => run(() => restoreCustomer(c.id, c.previous_status), "تمت إعادة العميل من الأرشيف", ["customers", "stats"])}>
                        <ArchiveRestore /> إعادة من الأرشيف
                      </Button>
                      <Button variant="destructive-outline" onClick={() => setDel(c)}>
                        <Trash2 /> حذف نهائي
                      </Button>
                    </div>
                  }
                />
              </div>
            ))}
          </div>
          </div>
        )}
        {hasMore && <ScrollSentinel onLoadMore={loadMore} rearmKey={loadedRows.length} disabled={q.isFetching} />}
      </div>
      <ConfirmDialog
        open={!!del}
        onOpenChange={(v) => !v && setDel(null)}
        destructive
        title={`حذف ${del?.name ?? ""} نهائيًا؟`}
        description="سيتم حذف العميل وكل خطوطه وفواتيره نهائيًا ولا يمكن التراجع."
        confirmLabel="حذف نهائي"
        onConfirm={async () => {
          if (del) await run(() => deleteCustomer(del.id), "تم حذف العميل", ["customers", "invoices", "stats"]);
        }}
      />
    </div>
  );
}
