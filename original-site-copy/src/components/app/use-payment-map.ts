import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { customerPaymentSummaryQuery } from "@/lib/data";
import { paymentStateFor, type DeadlineInvoice, type PaymentState } from "@/lib/rules";

import { useClock } from "./use-clock";

/** Map of the currently rendered customer ids to payment state, backed by a compact tenant RPC. */
export function usePaymentMap(ids: string[]) {
  const now = useClock();
  const normalizedIds = useMemo(() => [...new Set(ids)].sort(), [ids]);
  const visibleIds = useMemo(() => new Set(normalizedIds), [normalizedIds]);
  const summaryQuery = useQuery({
    ...customerPaymentSummaryQuery(),
    enabled: normalizedIds.length > 0,
  });

  const byCustomer = useMemo(() => {
    const by = new Map<string, { pendingInvoices: DeadlineInvoice[]; hasAnyInvoice: boolean }>();
    for (const row of summaryQuery.data ?? []) {
      if (!visibleIds.has(row.customer_id)) continue;
      by.set(row.customer_id, {
        hasAnyInvoice: row.has_any_invoice,
        pendingInvoices: row.pending_deadlines.map((deadline) => ({
          status: "pending",
          due_date: deadline.slice(0, 10),
          payment_deadline_at: deadline,
        })),
      });
    }
    return by;
  }, [summaryQuery.data, visibleIds]);

  return useMemo(
    () => (id: string): PaymentState => {
      const summary = byCustomer.get(id);
      return paymentStateFor(summary?.pendingInvoices ?? [], now, summary?.hasAnyInvoice ?? false);
    },
    [byCustomer, now],
  );
}
