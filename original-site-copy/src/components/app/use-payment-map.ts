import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { paymentMapInvoicesQuery } from "@/lib/data";
import { paymentStateFor, type DeadlineInvoice, type PaymentState } from "@/lib/rules";

import { useClock } from "./use-clock";

/** Map of customer id -> payment state, from the open (unpaid) invoices. */
export function usePaymentMap(enabled = true) {
  const now = useClock();
  const open = useQuery({ ...paymentMapInvoicesQuery(), enabled });
  // Index invoices only when query data changes, not on every clock tick.
  const byCustomer = useMemo(() => {
    const by = new Map<string, DeadlineInvoice[]>();
    for (const invoice of open.data ?? []) {
      const invoices = by.get(invoice.customer_id) ?? [];
      invoices.push(invoice);
      by.set(invoice.customer_id, invoices);
    }
    return by;
  }, [open.data]);

  return useMemo(
    () => (id: string): PaymentState => paymentStateFor(byCustomer.get(id) ?? [], now),
    [byCustomer, now],
  );
}
