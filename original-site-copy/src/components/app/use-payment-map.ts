import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { paymentMapInvoicesQuery } from "@/lib/data";
import { paymentStateFor, type DeadlineInvoice, type PaymentState } from "@/lib/rules";

import { useClock } from "./use-clock";

/** Map of customer id -> payment state, from the open (unpaid) invoices. */
export function usePaymentMap(enabled = true) {
  const now = useClock();
  const open = useQuery({ ...paymentMapInvoicesQuery(), enabled });
  return useMemo(() => {
    const by = new Map<string, DeadlineInvoice[]>();
    for (const i of open.data ?? []) {
      const arr = by.get(i.customer_id) ?? [];
      arr.push(i);
      by.set(i.customer_id, arr);
    }
    return (id: string): PaymentState => paymentStateFor(by.get(id) ?? [], now);
  }, [open.data, now]);
}
