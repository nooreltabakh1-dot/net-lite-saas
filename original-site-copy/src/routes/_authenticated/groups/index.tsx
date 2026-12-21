import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, Plus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, ErrorBox, Loading, Num, PageHeader, SearchBox, Segmented } from "@/components/app/common";
import { familyGroupCapacity, type GroupMember } from "@/components/app/group-utils";
import { ScrollSentinel } from "@/components/app/show-more";
import { appendUniqueGroupRows, groupsPageQuery, type GroupsPageRow } from "@/lib/data";
import { formatDate, todayCairo } from "@/lib/rules";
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

  useEffect(() => {
    const handle = window.setTimeout(() => setDebouncedSearch(search), 250);
    return () => window.clearTimeout(handle);
  }, [search]);

  useEffect(() => {
    setOffset(0);
    setLoadedRows([]);
    setHasMore(false);
  }, [tab, debouncedSearch]);

  const q = useQuery(groupsPageQuery({ tab, search: debouncedSearch, pageSize: 24, offset }));
  useEffect(() => {
    if (!q.data) return;
    setLoadedRows((current) => offset > 0 ? appendUniqueGroupRows(current, q.data) : q.data);
    setHasMore(q.data.some((row) => row.has_more));
  }, [q.data, offset]);

  const members = useMemo(() => new Map(loadedRows.map((group) => [
    group.group_number,
    group.members.map((member) => ({
      s: {
        id: "",
        family_number: group.group_number,
        status: member.status,
        renewal_day: member.renewal_day,
        activation_number: member.activation_number ?? "",
        package_type: member.package_type,
        label: null,
        package_name: null,
        size_gb: member.size_gb,
        price: null,
      },
      c: {
        id: member.customer_id,
        name: member.customer_name,
        status: member.customer_status,
        whatsapp_number: member.whatsapp_number,
      },
    } as GroupMember)),
  ])), [loadedRows]);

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
            { value: "d15", label: "تجديد 15" },
          ]}
        />
        <SearchBox value={search} onChange={setSearch} placeholder="ابحث برقم الخط أو اسم العميل أو أي رقم..." />
        {q.isLoading && loadedRows.length === 0 ? (
          <Loading />
        ) : q.error ? (
          <ErrorBox error={q.error} onRetry={() => q.refetch()} />
        ) : loadedRows.length === 0 ? (
          <EmptyState title="لا توجد خطوط عائله" hint="يُنشأ الخط تلقائيًا عند كتابة رقم العيلة في بيانات أي خط." />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {loadedRows.map((g) => {
              const m = members.get(g.group_number) ?? [];
              const active = m.filter((x) => x.s.status === "active" && x.c.status !== "archived");
              const quota = familyGroupCapacity(m);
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
                      <span className="shrink-0 text-sm text-muted-foreground">{active.length} عميل</span>
                    </div>
                    <div className="mt-3 rounded-xl border px-3 py-2 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground">المتبقي من 200 جيجا</span>
                        <strong className={quota.remainingGb < 0 ? "text-destructive" : "text-foreground"}>
                          <Num>{quota.remainingGb}</Num> جيجا
                        </strong>
                      </div>
                    </div>
                    {g.expiry_date && (
                      <div className={`mt-3 flex items-center justify-between rounded-xl border px-3 py-2 text-sm ${expired ? "border-destructive/30 bg-destructive-soft text-destructive" : "border-warning/30 bg-warning-soft text-warning"}`}>
                        <span className="flex items-center gap-1.5">
                          <CalendarClock className="size-4" /> معاد انتهاء الخصم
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
