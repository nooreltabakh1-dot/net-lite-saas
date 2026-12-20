import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { paymentMapInvoicesQuery } from "@/lib/data";
import { paymentStateFor, type DeadlineInvoice, type PaymentState } from "@/lib/rules";

import { useClock } from "./use-clock";

/** Map of customer id -> payment state, distinguishing no invoice history from fully paid history. */
export function usePaymentMap(enabled = true, customerIds?: string[]) {
  const now = useClock();
  const invoicesQuery = useQuery({
    ...paymentMapInvoicesQuery(customerIds),
    enabled: enabled && (customerIds === undefined || customerIds.length > 0),
  });
  // Index invoices only when query data changes, not on every clock tick.
  const byCustomer = useMemo(() => {
    const by = new Map<string, DeadlineInvoice[]>();
    for (const invoice of invoicesQuery.data ?? []) {
      const invoices = by.get(invoice.customer_id) ?? [];
      invoices.push(invoice);
      by.set(invoice.customer_id, invoices);
    }
    return by;
  }, [invoicesQuery.data]);

  return useMemo(
    () => (id: string): PaymentState => paymentStateFor(byCustomer.get(id) ?? [], now, byCustomer.has(id)),
    [byCustomer, now],
  );
}
