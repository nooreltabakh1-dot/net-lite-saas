import { lazy, Suspense, useMemo, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Pencil, Trash2, CalendarClock, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, ErrorBox, Loading, Num, Pill } from "@/components/app/common";
import { ConfirmDialog } from "@/components/app/confirm";
import { FamilyBroadcastDialog } from "@/components/app/family-broadcast-dialog";
import { WhatsAppIconLink } from "@/components/app/whatsapp";
import { familyGroupCapacity, membersByGroup } from "@/components/app/group-utils";
import { useRun } from "@/components/app/use-run";
import { groupMembersQuery, groupsQuery } from "@/lib/data";
import { deleteGroup } from "@/lib/actions";
import { familyDiscountExpiryLabel, formatDate, money, packageLabel } from "@/lib/rules";
import { useRenewalDays } from "@/lib/tenant-context";

const GroupDialog = lazy(() => import("@/components/app/group-dialog").then((module) => ({ default: module.GroupDialog })));

export const Route = createFileRoute("/_authenticated/groups/$number")({
  head: () => ({ meta: [{ title: "تفاصيل خط العائله | Net Lite" }, { name: "description", content: "تفاصيل خط العائله وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "تفاصيل خط العائله | Net Lite" }, { property: "og:description", content: "تفاصيل خط العائله وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: GroupPage,
});

function GroupPage() {
  const { number } = Route.useParams();
  const navigate = useNavigate();
  const gq = useQuery(groupsQuery());
  const cq = useQuery(groupMembersQuery());
  const [edit, setEdit] = useState(false);
  const [del, setDel] = useState(false);
  const [broadcast, setBroadcast] = useState(false);
  const { run } = useRun();
  const group = gq.data?.find((g) => g.group_number === number) ?? null;
  const members = useMemo(() => membersByGroup(cq.data ?? []).get(number) ?? [], [cq.data, number]);
  const { days, isWe } = useRenewalDays();

  if (gq.isLoading || cq.isLoading) return <Loading />;
  if (gq.error || cq.error)
    return (
      <ErrorBox
        error={gq.error ?? cq.error}
        onRetry={() => {
          void gq.refetch();
          void cq.refetch();
        }}
      />
    );
  if (!group && members.length === 0) return <EmptyState title="خط العائله غير موجود" action={<Button asChild><Link to="/groups">خطوط العائله</Link></Button>} />;

  const quota = familyGroupCapacity(members, group?.capacity_gb);
  const customerLimit = group?.customer_limit ?? null;
  const activeMembers = members.filter((m) => m.c.status !== "archived" && m.s.status === "active").length;
  const overLimit = customerLimit !== null && activeMembers >= customerLimit;
  const sections = days.map((d) => ({
    day: d,
    items: members.filter((m) => m.s.renewal_day === d && m.c.status !== "archived" && m.s.status === "active"),
  }));
  const inactive = members.filter((m) => m.c.status === "archived" || m.s.status !== "active");

  return (
    <div className="space-y-4">
      <Link to="/groups" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowRight className="size-4" /> العودة لخطوط العائله
      </Link>
      <Card>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 break-words text-2xl font-bold">
              {group?.name || "بدون اسم"}
            </h1>
            {group?.my_etisalat_number && (
              <p className="mt-1 text-xs text-muted-foreground">
                الرقم المربوط به ماي اتصالات: <Num>{group.my_etisalat_number}</Num>
              </p>
            )}
            <Num className="text-muted-foreground">{number}</Num>
          </div>
          {group && (
            <div className="flex shrink-0 gap-2">
              <Button
                variant="whatsapp"
                size="icon"
                onClick={() => setBroadcast(true)}
                aria-label="إرسال رسالة لكل عملاء الخط"
                title="إرسال رسالة لكل عملاء الخط"
              >
                <Send />
              </Button>
              <Button variant="outline" size="icon" onClick={() => setEdit(true)} aria-label="تعديل">
                <Pencil />
              </Button>
              <Button variant="destructive-outline" size="icon" onClick={() => setDel(true)} aria-label="حذف">
                <Trash2 />
              </Button>
            </div>
          )}
        </div>
        <div className="mt-4 rounded-xl border px-3 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-muted-foreground">المتبقي من {quota.capacityGb} جيجا</span>
            <strong className={`text-lg ${quota.remainingGb < 0 ? "text-destructive" : "text-foreground"}`}>
              <Num>{quota.remainingGb}</Num> جيجا
            </strong>
          </div>
        </div>
        {customerLimit !== null && (
          <div className={`mt-4 flex items-center justify-between rounded-xl border px-3 py-2 text-sm ${overLimit ? "border-destructive/30 bg-destructive-soft text-destructive" : ""}`}>
            <span>عدد العملاء على الخط</span>
            <span className="font-bold">
              <Num>{activeMembers}</Num> من <Num>{customerLimit}</Num>
            </span>
          </div>
        )}
        {group?.expiry_date && (
          <div className="mt-4 flex items-center justify-between rounded-xl border border-warning/30 bg-warning-soft px-3 py-2 text-warning">
            <span className="flex items-center gap-1.5 text-sm">
              <CalendarClock className="size-4" /> {familyDiscountExpiryLabel(isWe)}
            </span>
            <Num className="text-lg font-bold">{formatDate(group.expiry_date)}</Num>
          </div>
        )}
        {group?.notes && <p className="mt-3 text-sm text-muted-foreground">{group.notes}</p>}
      </Card>

      {sections.map(
        (sec) =>
          sec.items.length > 0 && (
            <section key={sec.day}>
              <h2 className="mb-2 font-bold">
                تجديد يوم {sec.day} ({sec.items.length})
              </h2>
              <div className="space-y-2">
                {sec.items.map(({ s, c }) => (
                  <Card key={s.id} className="flex items-center justify-between gap-3 p-3">
                    <Link to="/customers/$id" params={{ id: c.id }} className="min-w-0 flex-1">
                      <p className="truncate font-semibold">
                        {c.name}
                        {s.label && <span className="font-normal text-muted-foreground"> · {s.label}</span>}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {packageLabel(s)} · {money(s.price)}
                        {s.activation_number && <> · <Num>{s.activation_number}</Num></>}
                      </p>
                      <div className="mt-1 flex gap-1">
                        {s.package_type === "air" && <Pill tone="info">Air — لا يُنسخ</Pill>}
                        {c.status === "reserved" && <Pill tone="info">محجوز</Pill>}
                      </div>
                    </Link>
                    <div className="flex shrink-0 items-center gap-2">
                      <WhatsAppIconLink phone={c.whatsapp_number} />
                    </div>
                  </Card>
                ))}
              </div>
            </section>
          ),
      )}
      {inactive.length > 0 && (
        <section>
          <h2 className="mb-2 font-bold text-muted-foreground">غير نشط ({inactive.length})</h2>
          <div className="space-y-2 opacity-70">
            {inactive.map(({ s, c }) => (
              <Link key={s.id} to="/customers/$id" params={{ id: c.id }} className="block">
                <Card className="p-3 text-sm">
                  {c.name} · {packageLabel(s)} {c.status === "archived" ? "· مؤرشف" : "· موقوف"}
                </Card>
              </Link>
            ))}
          </div>
        </section>
      )}
      {members.length === 0 && <EmptyState title="لا يوجد عملاء في هذه المجموعة بعد" />}

      {edit && (
        <Suspense fallback={null}>
          <GroupDialog
            open={edit}
            onOpenChange={setEdit}
            group={group}
            onSaved={(nextNumber) => {
              if (nextNumber !== number) {
                navigate({ to: "/groups/$number", params: { number: nextNumber }, replace: true });
              }
            }}
          />
        </Suspense>
      )}
      <ConfirmDialog
        open={del}
        onOpenChange={setDel}
        destructive
        title="حذف المجموعة؟"
        description="سيُحذف سجل خط العائله فقط (الاسم ومعاد الخصم). بيانات العملاء وخطوطهم لا تتأثر."
        confirmLabel="حذف"
        onConfirm={async () => {
          if (!group) return;
          const r = await run(() => deleteGroup(group.id), "تم حذف خط العائله", ["groups"]);
          if (r !== undefined) navigate({ to: "/groups", replace: true });
        }}
      />
      {group && (
        <FamilyBroadcastDialog
          open={broadcast}
          onOpenChange={setBroadcast}
          groupNumber={number}
          groupName={group.name || ""}
        />
      )}
    </div>
  );
}
