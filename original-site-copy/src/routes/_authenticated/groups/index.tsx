import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, Plus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, ErrorBox, Num, PageHeader, SectionLoadingSkeleton, SearchBox, Segmented } from "@/components/app/common";
import { familyGroupCapacity } from "@/components/app/group-utils";
import { ScrollSentinel } from "@/components/app/show-more";
import { appendUniqueGroupRows, groupsPageQuery, type GroupsPageRow } from "@/lib/data";
import { useRenewalDays } from "@/lib/tenant-context";
import { familyDiscountExpiryLabel, formatDate, todayCairo } from "@/lib/rules";
import { GroupDialog } from "@/components/app/group-dialog";

export const Route = createFileRoute("/_authenticated/groups/")({
  head: () => ({ meta: [{ title: "خطوط العائله | Net Lite" }, { name: "description", content: "خطوط العائله وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "المجموعات العائلية و Emerald | Net Lite" }, { property: "og:description", content: "المجموعات العائلية و Emerald وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: Groups,
});

function Groups() {
  const [tab, setTab] = useState<"all" | "d1" | "d15">("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [loadedRows, setLoadedRows] = useState<GroupsPageRow[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const today = todayCairo();
  const { secondDay, isWe } = useRenewalDays();

  useEffect(() => {
    const handle = window.setTimeout(() => setDebouncedSearch(search), 250);
    return () => window.clearTimeout(handle);
  }, [search]);

  useEffect(() => {
    setOffset(0);
    setLoadedRows([]);
    setHasMore(false);
  }, [tab, debouncedSearch]);

  const q = useQuery({
    queryKey: ["groups", "page", tab, debouncedSearch, offset],
    queryFn: () => groupsPageQuery(tab, debouncedSearch, offset, 24),
    staleTime: 15_000,
  });

  useEffect(() => {
    if (!q.data) return;
    setLoadedRows((current) => offset > 0 ? appendUniqueGroupRows(current, q.data) : q.data);
    setHasMore(q.data.some((row) => row.has_more));
  }, [q.data, offset]);

  const loadMore = () => {
    if (!hasMore || q.isFetching || loadedRows.length === 0) return;
    setOffset(loadedRows.length);
  };

  return (
    <div>
      <PageHeader
        title="خطوط العائله"
        action={<NewGroupDialog />}
      />
      <div className="space-y-3">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "all", label: "الكل" },
            { value: "d1", label: "تجديد 1" },
            { value: "d15", label: `تجديد ${secondDay}` },
          ]}
        />
        <SearchBox value={search} onChange={setSearch} placeholder="ابحث برقم الخط أو اسم العميل أو أي رقم..." />
        {q.isLoading && loadedRows.length === 0 ? (
          <SectionLoadingSkeleton rows={4} />
        ) : q.error ? (
          <ErrorBox error={q.error} onRetry={() => q.refetch()} />
        ) : loadedRows.length === 0 ? (
          <EmptyState title="لا توجد خطوط عائله" hint="يُنشأ الخط تلقائيًا عند كتابة رقم العيلة في بيانات أي خط." />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {loadedRows.map((g) => {
              const m = g.members.map((member) => ({
                s: {
                  status: member.status,
                  renewal_day: member.renewal_day,
                  package_type: member.package_type,
                  size_gb: member.size_gb,
                  activation_number: member.activation_number,
                  line_number: member.line_number,
                  family_number: g.group_number,
                },
                c: {
                  name: member.customer_name,
                  status: member.customer_status,
                  whatsapp_number: member.whatsapp_number,
                },
              }));
              const active = m.filter((x) => x.s.status === "active" && x.c.status !== "archived");
              const quota = familyGroupCapacity(m as Parameters<typeof familyGroupCapacity>[0], g.capacity_gb);
              const limit = g.customer_limit ?? null;
              const overLimit = limit !== null && active.length >= limit;
              const expired = g.expiry_date && g.expiry_date < today;
              return (
                <Card key={g.group_id}>
                  <Link to="/groups/$number" params={{ number: g.group_number }} className="block">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 truncate text-lg font-bold">
                          <Users className="size-4 text-muted-foreground" />
                          {g.name || "بدون اسم"}
                        </p>
                        {g.my_etisalat_number && (
                          <p className="mt-1 text-xs text-muted-foreground">
                            الرقم المربوط به ماي اتصالات: <Num>{g.my_etisalat_number}</Num>
                          </p>
                        )}
                        <Num className="text-sm text-muted-foreground">{g.group_number}</Num>
                      </div>
                      <span className={`shrink-0 text-sm ${overLimit ? "font-semibold text-destructive" : "text-muted-foreground"}`}>
                        {limit !== null ? `${active.length} من ${limit} عميل` : `${active.length} عميل`}
                      </span>
                    </div>
                    <div className="mt-3 rounded-xl border px-3 py-2 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground">المتبقي من {quota.capacityGb} جيجا</span>
                        <strong className={quota.remainingGb < 0 ? "text-destructive" : "text-foreground"}>
                          <Num>{quota.remainingGb}</Num> جيجا
                        </strong>
                      </div>
                    </div>
                    {g.expiry_date && (
                      <div className={`mt-3 flex items-center justify-between rounded-xl border px-3 py-2 text-sm ${expired ? "border-destructive/30 bg-destructive-soft text-destructive" : "border-warning/30 bg-warning-soft text-warning"}`}>
                        <span className="flex items-center gap-1.5">
                          <CalendarClock className="size-4" /> {familyDiscountExpiryLabel(isWe)}
                        </span>
                        <Num className="font-bold">{formatDate(g.expiry_date)}</Num>
                      </div>
                    )}
                  </Link>
                </Card>
              );
            })}
          </div>
        )}
        {hasMore && <ScrollSentinel onLoadMore={loadMore} rearmKey={loadedRows.length} disabled={q.isFetching} />}
      </div>
    </div>
  );
}

function NewGroupDialog() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button className="nl-new-customer-button h-11 rounded-full px-5 text-white" onClick={() => setOpen(true)} aria-label="خط جديد">
        <span>خط جديد</span>
        <Plus className="size-5" />
      </Button>
      <GroupDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
