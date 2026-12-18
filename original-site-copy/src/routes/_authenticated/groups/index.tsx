import { lazy, Suspense, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, Copy, Plus, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, ErrorBox, Loading, Num, PageHeader, Pill, SearchBox, Segmented, copyText } from "@/components/app/common";
import { copyableNumbers, familyGroupCapacity, membersByGroup } from "@/components/app/group-utils";
import { useShowMore } from "@/components/app/show-more";
import { groupMembersQuery, groupsQuery } from "@/lib/data";
import { formatDate, todayCairo } from "@/lib/rules";
import { normalizeQuery } from "@/lib/search";

const GroupDialog = lazy(() => import("@/components/app/group-dialog").then((module) => ({ default: module.GroupDialog })));

export const Route = createFileRoute("/_authenticated/groups/")({
  head: () => ({ meta: [{ title: "خطوط العائله | Net Lite" }, { name: "description", content: "خطوط العائله وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "المجموعات العائلية و Emerald | Net Lite" }, { property: "og:description", content: "المجموعات العائلية و Emerald وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: Groups,
});

function Groups() {
  const gq = useQuery(groupsQuery());
  const cq = useQuery(groupMembersQuery());
  const [tab, setTab] = useState<"all" | "d1" | "d15">("all");
  const [search, setSearch] = useState("");
  const [add, setAdd] = useState(false);
  const members = useMemo(() => membersByGroup(cq.data ?? []), [cq.data]);
  const today = todayCairo();

  const list = useMemo(() => {
    const q = normalizeQuery(search);
    return (gq.data ?? []).filter((g) => {
      const m = members.get(g.group_number) ?? [];
      if (tab === "d1" && !m.some((x) => x.s.status === "active" && x.s.renewal_day === 1)) return false;
      if (tab === "d15" && !m.some((x) => x.s.status === "active" && x.s.renewal_day === 15)) return false;
      if (!q) return true;
      return (
        g.group_number.includes(q) ||
        normalizeQuery(g.name).includes(q) ||
        m.some((x) => normalizeQuery(x.c.name).includes(q) || x.s.activation_number.includes(q) || x.c.whatsapp_number.includes(q))
      );
    });
  }, [gq.data, members, tab, search]);
  const { visible, more } = useShowMore(list, `${tab}|${search}`);

  return (
    <div>
      <PageHeader
        title="خطوط العائله"
        action={
          <Button size="icon" className="size-12 rounded-full" onClick={() => setAdd(true)} aria-label="خط عائله جديد">
            <Plus className="size-5" />
          </Button>
        }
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
        {gq.isLoading || cq.isLoading ? (
          <Loading />
        ) : gq.error ? (
          <ErrorBox error={gq.error} onRetry={() => gq.refetch()} />
        ) : list.length === 0 ? (
          <EmptyState title="لا توجد خطوط عائله" hint="يُنشأ الخط تلقائيًا عند كتابة رقم العيلة في بيانات أي خط." />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {visible.map((g) => {
              const m = members.get(g.group_number) ?? [];
              const active = m.filter((x) => x.s.status === "active" && x.c.status !== "archived");
              const nums = copyableNumbers(m);
              const quota = familyGroupCapacity(m);
              const expired = g.expiry_date && g.expiry_date < today;
              return (
                <Card key={g.id}>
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
                      <p className="mt-1 text-xs text-muted-foreground">
                        مخصص: <Num>{quota.allocatedGb}</Num> من <Num>{quota.capacityGb}</Num> جيجا
                      </p>
                      {quota.remainingGb < 0 && <p className="mt-1 text-xs font-medium text-destructive">إجمالي الباقات تجاوز سعة الخط الأساسي</p>}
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
                  <Button
                    variant="secondary"
                    className="mt-3 w-full"
                    onClick={() => (nums.length ? copyText(nums.join("\n"), `تم نسخ ${nums.length} رقم تفعيل`) : toast.error("لا توجد أرقام تفعيل نشطة في هذه المجموعة"))}
                  >
                    <Copy /> نسخ أرقام التفعيل ({nums.length})
                  </Button>
                </Card>
              );
            })}
          </div>
        )}
        {more}
      </div>
      {add && (
        <Suspense fallback={null}>
          <GroupDialog open={add} onOpenChange={setAdd} />
        </Suspense>
      )}
    </div>
  );
}
