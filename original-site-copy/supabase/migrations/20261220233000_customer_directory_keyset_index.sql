-- no transaction
-- Build the replacement index without blocking customer writes.
-- Keep customers_tenant_created_idx untouched: if this build fails, the old
-- index remains available. Drop only a prior failed/partial copy of this new
-- index so the migration can be retried safely.
DROP INDEX CONCURRENTLY IF EXISTS public.customers_tenant_created_id_idx;

CREATE INDEX CONCURRENTLY customers_tenant_created_id_idx
  ON public.customers (tenant_id, created_at DESC, id DESC);
