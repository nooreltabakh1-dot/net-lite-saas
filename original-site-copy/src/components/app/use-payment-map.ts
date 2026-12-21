import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { currentTenantIdQuery, paymentStatesQuery } from "@/lib/data";
import type { PaymentState } from "@/lib/rules";

import { useClock } from "./use-clock";

/** Map of customer id -> server-derived payment state for the currently rendered rows. */
export function usePaymentMap(ids: string[]) {
  const now = useClock();
  const normalizedIds = useMemo(() => [...new Set(ids)].sort(), [ids]);
  const tenantQuery = useQuery({ ...currentTenantIdQuery(), enabled: normalizedIds.length > 0 });
  const statesQuery = useQuery({
    ...paymentStatesQuery(tenantQuery.data ?? "", normalizedIds),
    enabled: Boolean(tenantQuery.data) && normalizedIds.length > 0,
    refetchInterval: 60_000,
  });

  return useMemo(
    () => (id: string): PaymentState => statesQuery.data?.[id] ?? "none",
    [statesQuery.data, now],
  );
}
