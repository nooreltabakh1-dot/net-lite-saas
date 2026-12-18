import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { MessageCircle, Phone } from "lucide-react";
import { Card, CustomerStatusBadge, Num, PaymentBadge, VipCrown } from "./common";
import type { ActiveCustomerListItem, ArchivedCustomerListItem, BookingCustomerListItem, CustomerWithLines, SearchCustomerListItem } from "@/lib/data";
import { money, packageLabel, type PaymentState } from "@/lib/rules";

export function lineSummary(c: Pick<CustomerWithLines, "subscriptions"> | ActiveCustomerListItem | ArchivedCustomerListItem | BookingCustomerListItem | SearchCustomerListItem) {
  const lines = c.subscriptions.filter((l) => l.status === "active");
  if (lines.length === 0) return { text: "بدون خطوط نشطة", days: "" };
  const total = lines.reduce((s, l) => s + Number(l.price), 0);
  const days = Array.from(new Set(lines.map((l) => l.renewal_day))).sort().join(" و ");
  if (lines.length === 1) return { text: `${packageLabel(lines[0]!)} · ${money(lines[0]!.price)}`, days };
  return { text: `${lines.length} خطوط · ${money(total)}`, days };
}

export function CustomerCard({ c, payment, footer, showStatus, glass = false }: { c: CustomerWithLines | ActiveCustomerListItem | ArchivedCustomerListItem | BookingCustomerListItem | SearchCustomerListItem; payment?: PaymentState | undefined; footer?: ReactNode; showStatus?: boolean | undefined; glass?: boolean | undefined }) {
  const sum = lineSummary(c);
  return (
    <Card className={glass ? "nl-customer-glass-card p-0" : "p-0"}>
      <Link to="/customers/$id" params={{ id: c.id }} className={glass ? "block p-3" : "block p-4"}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 truncate text-base font-bold">
              {c.is_vip && <VipCrown />}
              {c.name}
            </p>
            <p className="mt-0 truncate text-sm text-muted-foreground">{sum.text}</p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {payment && <PaymentBadge state={payment} />}
            {showStatus && <CustomerStatusBadge status={c.status} />}
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          {sum.days && <span className="text-muted-foreground">تجديد: يوم {sum.days}</span>}
          {c.renewal_number && (
            <span className="flex items-center gap-1 text-muted-foreground">
              <Phone className="size-3.5" />
              <Num>{c.renewal_number}</Num>
            </span>
          )}
          {c.whatsapp_number && (
            <span className="flex items-center gap-1 text-success">
              <MessageCircle className="size-3.5" />
              <Num>{c.whatsapp_number}</Num>
            </span>
          )}
        </div>
      </Link>
      {footer && <div className="border-t p-3">{footer}</div>}
    </Card>
  );
}
