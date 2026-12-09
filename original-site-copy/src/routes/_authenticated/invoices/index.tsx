import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Card, EmptyState, ErrorBox, Loading, PageHeader, SearchBox, Segmented } from "@/components/app/common";
import { InvoiceRow } from "@/components/app/invoice-dialogs";
import { useShowMore } from "@/components/app/show-more";
import { invoicesQuery } from "@/lib/data";
import { money, todayCairo, isOverdue } from "@/lib/rules";
import { useClock } from "@/components/app/use-clock";
import { normalizeQuery } from "@/lib/search";

export const Route = createFileRoute("/_authenticated/invoices/")({
  head: () => ({ meta: [{ title: "الفواتير | Net Lite" }, { name: "description", content: "الفواتير وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "الفواتير | Net Lite" }, { property: "og:description", content: "الفواتير وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: InvoicesPage,
});

function InvoicesPage() {
  const today = todayCairo();
  const now = useClock();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [status, setStatus] = useState<"all" | "pending" | "overdue" | "paid">("all");
  const [search, setSearch] = useState("");
  const q = useQuery(invoicesQuery({ month: month || undefined, status: status === "paid" ? "paid" : status === "all" ? "all" : "pending" }));

  const list = useMemo(() => {
    const s = normalizeQuery(search);
    return (q.data ?? []).filter((i) => {
      if (status === "overdue" && !isOverdue(i, now)) return false;
      if (status === "pending" && isOverdue(i, now)) return false;
      if (!s) return true;
      return (
        i.invoice_number.toLowerCase().includes(s) ||
        normalizeQuery(i.customer?.name ?? "").includes(s) ||
        (i.customer?.whatsapp_number ?? "").includes(s) ||
        (i.subscription?.activation_number ?? "").includes(s)
      );
    });
  }, [q.data, status, search, now]);
  const { visible, more } = useShowMore(list, `${month}|${status}|${search}`, 30);
  const total = list.reduce((s, i) => s + Number(i.amount), 0);
  const paidTotal = list.filter((i) => i.status === "paid").reduce((s, i) => s + Number(i.amount), 0);

  return (
    <div>
      <PageHeader title="الفواتير" subtitle="الفواتير تصدر تلقائيًا مع مواعيد التجديد، ويمكن إصدارها يدويًا من صفحة العميل." />
      <div className="space-y-3">
        <div className="grid grid-cols-[auto_1fr] items-center gap-2">
          <span className="text-sm text-muted-foreground">شهر الاستحقاق</span>
          <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        </div>
        <Segmented
          value={status}
          onChange={setStatus}
          options={[
            { value: "all", label: "الكل" },
            { value: "pending", label: "مهلة السداد" },
            { value: "overdue", label: "متأخرة" },
            { value: "paid", label: "مدفوعة" },
          ]}
        />
        <SearchBox value={search} onChange={setSearch} placeholder="رقم الفاتورة أو اسم العميل أو رقم..." />
        <div className="grid grid-cols-3 gap-2">
          <Card className="p-3"><p className="text-xs text-muted-foreground">العدد</p><p className="text-lg font-bold">{list.length}</p></Card>
          <Card className="p-3"><p className="text-xs text-muted-foreground">الإجمالي</p><p className="text-lg font-bold">{money(total)}</p></Card>
          <Card className="p-3"><p className="text-xs text-muted-foreground">المدفوع</p><p className="text-lg font-bold text-success">{money(paidTotal)}</p></Card>
        </div>
        {q.isLoading ? (
          <Loading />
        ) : q.error ? (
          <ErrorBox error={q.error} onRetry={() => q.refetch()} />
        ) : list.length === 0 ? (
          <EmptyState title="لا توجد فواتير" hint="غيّر الشهر أو الفلتر." />
        ) : (
          <div className="space-y-2">
            {visible.map((i) => (
              <InvoiceRow key={i.id} invoice={i} showCustomer />
            ))}
          </div>
        )}
        {more}
      </div>
    </div>
  );
}
