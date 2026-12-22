import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { currentTenantIdQuery, paymentStatesQuery } from "@/lib/data";
import type { PaymentState } from "@/lib/rules";

/**
 * Map of the currently rendered customer ids to payment state, backed by the
 * paged tenant RPC so each screen asks only for the customers it shows.
 */
export function usePaymentMap(ids: string[]) {
  const normalizedIds = useMemo(() => [...new Set(ids)].sort(), [ids]);
  const tenantIdQuery = useQuery(currentTenantIdQuery());
  const tenantId = tenantIdQuery.data ?? null;
  const statesQuery = useQuery({
    ...paymentStatesQuery(tenantId ?? "", normalizedIds),
    enabled: tenantId !== null && normalizedIds.length > 0,
  });

  const states = statesQuery.data;

  const paymentState = useMemo(() => {
    return (id: string): PaymentState => states?.[id] ?? "none";
  }, [states]);

  return { paymentState, error: statesQuery.error ?? tenantIdQuery.error };
}
