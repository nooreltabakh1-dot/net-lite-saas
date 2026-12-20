import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ArchiveRestore, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorBox, PageHeader, SectionLoadingSkeleton, SearchBox } from "@/components/app/common";
import { CustomerCard } from "@/components/app/customer-card";
import { ConfirmDialog } from "@/components/app/confirm";
import { useRun } from "@/components/app/use-run";
import { usePaymentMap } from "@/components/app/use-payment-map";
import { ARCHIVED_CUSTOMER_PAGE_SIZE, archivedCustomerListQuery, fetchArchivedCustomerPage, type ArchivedCustomerListItem } from "@/lib/data";
import { deleteCustomer, restoreCustomer } from "@/lib/actions";
import { customerMatches } from "@/lib/search";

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
  const q = useInfiniteQuery({
    queryKey: ["customers", "archived-pages"],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => fetchArchivedCustomerPage(pageParam),
    getNextPageParam: (lastPage, allPages) =>
      lastPage.length === ARCHIVED_CUSTOMER_PAGE_SIZE ? allPages.length : undefined,
    enabled: search.trim().length === 0,
    staleTime: 5 * 60_000,
  });
  // Preserve full-list search semantics: searching switches to the existing
  // complete query rather than silently searching only the loaded pages.
  const searchQuery = useQuery({
    ...archivedCustomerListQuery(),
    enabled: search.trim().length > 0,
  });
  const customerIds = useMemo(() => archived.map((customer) => customer.id), [archived]);
  const pay = usePaymentMap(true, customerIds);
  const [del, setDel] = useState<Pick<ArchivedCustomerListItem, "id" | "name"> | null>(null);
  const { run, busy } = useRun();
  const archived = useMemo(
    () => (search.trim() ? searchQuery.data ?? [] : q.data?.pages.flat() ?? []),
    [search, searchQuery.data, q.data],
  );
  const list = useMemo(() => archived.filter((c) => customerMatches(c, search)), [archived, search]);

  return (
    <div>
      <PageHeader title="الأرشيف" subtitle={`${archived.length} عميل ظاهر · لا تصدر لهم فواتير جديدة`} />
      <SearchBox value={search} onChange={setSearch} />
      <div className="mt-3">
        {(search.trim() ? searchQuery.isLoading : q.isLoading) ? (
          <SectionLoadingSkeleton rows={4} />
        ) : (search.trim() ? searchQuery.error : q.error) ? (
          <ErrorBox error={(search.trim() ? searchQuery.error : q.error)!} onRetry={() => { if (search.trim()) void searchQuery.refetch(); else void q.refetch(); }} />
        ) : list.length === 0 ? (
          <EmptyState title="الأرشيف فارغ" />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {list.map((c) => (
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
        )}
        {!search.trim() && q.hasNextPage && (
          <div className="flex justify-center pt-2">
            <Button variant="outline" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
              {q.isFetchingNextPage ? "جارٍ تحميل المزيد..." : "المزيد"}
            </Button>
          </div>
        )}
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
