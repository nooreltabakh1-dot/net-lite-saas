import type { ReactNode } from "react";
import { ErrorBox, Loading } from "./common";

/** The shape any useQuery result already has; nothing extra to pass. */
export interface QueryStateResult<T> {
  data: T | undefined;
  error: unknown;
  isLoading: boolean;
  refetch: () => unknown;
}

/**
 * Renders a query's three real states in one place: an error box with retry when it
 * failed, a loading state while it runs, and the children only once there is data.
 * A page cannot show "no data" while its query is in error.
 */
export function QueryState<T>({
  query,
  loading,
  children,
}: {
  query: QueryStateResult<T>;
  loading?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  if (query.error) return <ErrorBox error={query.error} onRetry={() => void query.refetch()} />;
  if (query.data === undefined) return <>{loading ?? <Loading />}</>;
  return <>{children(query.data)}</>;
}
