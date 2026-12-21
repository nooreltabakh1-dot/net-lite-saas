-- no transaction
DROP INDEX CONCURRENTLY IF EXISTS public.subscriptions_tenant_renewal_day_active_idx;
CREATE INDEX CONCURRENTLY subscriptions_tenant_renewal_day_active_idx
  ON public.subscriptions (tenant_id, renewal_day) WHERE status = 'active';
