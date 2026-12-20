import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { customerPaymentSummaryQuery } from "@/lib/data";
import { paymentStateFor, type DeadlineInvoice, type PaymentState } from "@/lib/rules";

import { useClock } from "./use-clock";

/** Map of customer id -> payment state, without downloading the invoice history. */
export function usePaymentMap(enabled = true) {
  const now = useClock();
  const summaryQuery = useQuery({ ...customerPaymentSummaryQuery(), enabled });

  // Keep only unpaid invoice deadlines; paid history is represented by has_any_invoice.
  const byCustomer = useMemo(() => {
    const by = new Map<string, { pendingInvoices: DeadlineInvoice[]; hasAnyInvoice: boolean }>();
    for (const row of summaryQuery.data ?? []) {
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
  }, [summaryQuery.data]);

  return useMemo(
    () => (id: string): PaymentState => {
      const summary = byCustomer.get(id);
      return paymentStateFor(summary?.pendingInvoices ?? [], now, summary?.hasAnyInvoice ?? false);
    },
    [byCustomer, now],
  );
}
