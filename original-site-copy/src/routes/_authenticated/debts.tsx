import { lazy, Suspense, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Bell, Send, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, ErrorBox, Loading, Num, PageHeader, Pill, SearchBox, Segmented, VipCrown } from "@/components/app/common";
import { PaymentRequestButtons } from "@/components/app/whatsapp";
const PayDialog = lazy(() => import("@/components/app/invoice-dialogs").then((module) => ({ default: module.PayDialog })));
import { useShowMore } from "@/components/app/show-more";
import { useWhatsApp } from "@/components/app/use-whatsapp";
import { ConfirmDialog } from "@/components/app/confirm";
import { paymentMessage } from "@/lib/messages";
import { openInvoicesQuery, type InvoiceWithRefs } from "@/lib/data";
import { deadlineLabel, formatDateTime, isOverdue, money, packageLabel, whatsappLink } from "@/lib/rules";
import { useClock } from "@/components/app/use-clock";
import { normalizeQuery } from "@/lib/search";

export const Route = createFileRoute("/_authenticated/debts")({
  head: () => ({ meta: [{ title: "غير المسددين والمديونيات | Net Lite" }, { name: "description", content: "غير المسددين والمديونيات وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "غير المسددين والمديونيات | Net Lite" }, { property: "og:description", content: "غير المسددين والمديونيات وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: Debts,
});

type Group = { customerId: string; name: string; phone: string; isVip: boolean; invoices: InvoiceWithRefs[]; total: number; overdue: boolean; lastSent: string | null };

function Debts() {
  const q = useQuery(openInvoicesQuery());
  const now = useClock();
  const [tab, setTab] = useState<"all" | "overdue" | "not_sent" | "sent">("all");
  const [search, setSearch] = useState("");
  const [pay, setPay] = useState<InvoiceWithRefs | null>(null);
  const wa = useWhatsApp();
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulk, setBulk] = useState<{ done: number; total: number; failed: number } | null>(null);

  // Group invoices only when server data changes; the live clock should only
  // refresh deadline status, not rebuild every customer's invoice group.
  const grouped = useMemo(() => {
    const m = new Map<string, Group>();
    for (const i of q.data ?? []) {
      if (!i.customer || i.customer.status === "archived") continue;
      const g =
        m.get(i.customer_id) ??
        ({
          customerId: i.customer_id,
          name: i.customer.name,
          phone: i.customer.whatsapp_number || i.customer.renewal_number,
          isVip: i.customer.is_vip,
          invoices: [],
          total: 0,
          overdue: false,
          lastSent: null,
        } as Group);
      g.invoices.push(i);
      g.total += Number(i.amount);
      if (i.payment_request_sent_at && (!g.lastSent || i.payment_request_sent_at > g.lastSent)) g.lastSent = i.payment_request_sent_at;
      m.set(i.customer_id, g);
    }
    return Array.from(m.values());
  }, [q.data]);

  const groups = useMemo(
    () => grouped
      .map((group) => ({ ...group, overdue: group.invoices.some((invoice) => isOverdue(invoice, now)) }))
      .sort((a, b) => Number(b.overdue) - Number(a.overdue) || b.total - a.total),
    [grouped, now],
  );

  const list = useMemo(() => {
    const s = normalizeQuery(search);
    return groups.filter((g) => {
      if (tab === "overdue" && !g.overdue) return false;
      if (tab === "not_sent" && g.lastSent) return false;
      if (tab === "sent" && !g.lastSent) return false;
      if (!s) return true;
      return normalizeQuery(g.name).includes(s) || g.phone.includes(s) || g.invoices.some((i) => (i.subscription?.activation_number ?? "").includes(s));
    });
  }, [groups, tab, search]);
  const { visible, more } = useShowMore(list, `${tab}|${search}`);
  const totalDebt = groups.reduce((s, g) => s + g.total, 0);
  const notSent = groups.filter((g) => !g.lastSent && whatsappLink(g.phone));

  /** Sends payment requests one by one (with a pause, to protect the WhatsApp number). */
  async function sendBulk() {
    const targets = [...notSent];
    let failed = 0;
    setBulk({ done: 0, total: targets.length, failed: 0 });
    for (let i = 0; i < targets.length; i++) {
      const g = targets[i];
      if (!g) continue;
      const err = await wa.sendSilently({
        phone: g.phone,
        text: paymentMessage(wa.settings, g.name, g.invoices),
        kind: "payment_request",
        customerId: g.customerId,
        invoiceIds: g.invoices.map((x) => x.id),
      });
      if (err) {
        failed++;
        if (i === 0 && /تعذر إكمال طلب واتساب|خدمة واتساب/.test(err)) {
          toast.error(err);
          break;
        }
      }
      setBulk({ done: i + 1, total: targets.length, failed });
      if (i < targets.length - 1) await new Promise((r) => setTimeout(r, 1000));
    }
    await q.refetch();
    setBulk(null);
    if (failed) toast.warning(`تم الإرسال لـ ${targets.length - failed} عميل، وتعذر ${failed}`);
    else toast.success(`تم إرسال طلب الدفع لـ ${targets.length} عميل ✅`);
  }

  return (
    <div>
      <PageHeader title="غير المسددين والمديونيات" subtitle={`${groups.length} عميل · إجمالي ${money(totalDebt)}`} />
      <div className="space-y-3">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "all", label: "الكل", count: groups.length },
            { value: "overdue", label: "متأخرون", count: groups.filter((g) => g.overdue).length },
            { value: "not_sent", label: "لم يُرسل طلب", count: groups.filter((g) => !g.lastSent).length },
            { value: "sent", label: "تم الإرسال", count: groups.filter((g) => g.lastSent).length },
          ]}
        />
        {wa.direct && notSent.length > 0 && (
          <Button variant="whatsapp" className="w-full" disabled={!!bulk} onClick={() => setBulkOpen(true)}>
            {bulk ? (
              <>
                <Loader2 className="animate-spin" /> جارٍ الإرسال {bulk.done} / {bulk.total}
              </>
            ) : (
              <>
                <Send /> إرسال طلب دفع لكل من لم يُرسل له ({notSent.length})
              </>
            )}
          </Button>
        )}
        <SearchBox value={search} onChange={setSearch} />
        {q.isLoading ? (
          <Loading />
        ) : q.error ? (
          <ErrorBox error={q.error} onRetry={() => q.refetch()} />
        ) : list.length === 0 ? (
          <EmptyState title="لا توجد مديونيات هنا 👌" />
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            {visible.map((g) => (
              <Card key={g.customerId}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link to="/customers/$id" params={{ id: g.customerId }} className="flex items-center gap-1.5 text-lg font-bold hover:underline">
                      {g.isVip && <VipCrown />}
                      {g.name}
                    </Link>
                    <Num className="text-sm text-muted-foreground">{g.phone || "—"}</Num>
                  </div>
                  <div className="text-end">
                    <p className="text-lg font-bold">{money(g.total)}</p>
                    {g.overdue ? <Pill tone="destructive">متأخر</Pill> : <Pill tone="warning">في مهلة السداد</Pill>}
                  </div>
                </div>
                <div className="my-3 space-y-1.5">
                  {g.invoices.map((i) => (
                    <div key={i.id} className="nl-liquid-card flex items-center justify-between gap-2 rounded-xl bg-muted/60 px-3 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="truncate">
                          {i.subscription ? `${i.subscription.label ? i.subscription.label + " · " : ""}${packageLabel(i.subscription)}` : i.invoice_number}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          آخر موعد للسداد {deadlineLabel(i)} · {money(i.amount)}
                          {isOverdue(i, now) && <span className="text-destructive"> · متأخر</span>}
                        </p>
                      </div>
                      <Button size="sm" variant="whatsapp-outline" onClick={() => setPay(i)}>
                        <CheckCircle2 /> دفع
                      </Button>
                    </div>
                  ))}
                </div>
                {g.lastSent && (
                  <p className="mb-2 flex items-center gap-1 text-xs text-muted-foreground">
                    <Bell className="size-3.5" /> آخر طلب سداد: <Num>{formatDateTime(g.lastSent)}</Num>
                  </p>
                )}
                {g.overdue && <p className="mb-3 text-sm font-semibold text-destructive">انتهت المهلة — مستحق للإزالة من الباقة، بانتظار تأكيد المسؤول؛ لم تتم إزالة الخط.</p>}
                <PaymentRequestButtons name={g.name} phone={g.phone} invoices={g.invoices} customerId={g.customerId} />
              </Card>
            ))}
          </div>
        )}
        {more}
      </div>
      {pay && (
        <Suspense fallback={null}>
          <PayDialog open={!!pay} onOpenChange={(v) => !v && setPay(null)} invoice={pay} />
        </Suspense>
      )}
      <ConfirmDialog
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        title={`إرسال طلب دفع لـ ${notSent.length} عميل؟`}
        description="ستُرسل الرسائل تلقائيًا من رقم واتساب النشاط من خلال نت لايت، رسالة كل بضع ثوانٍ. اترك الصفحة مفتوحة حتى ينتهي الإرسال."
        confirmLabel="إرسال"
        onConfirm={() => void sendBulk()}
      />
    </div>
  );
}
