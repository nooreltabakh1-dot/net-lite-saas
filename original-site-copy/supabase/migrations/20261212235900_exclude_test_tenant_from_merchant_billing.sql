-- Keep the dedicated platform test tenant outside merchant billing surfaces.
-- Existing billing rows are retained for owner audit/history; test-tenant users
-- cannot read them or create new merchant subscription requests.
drop policy if exists "owner and tenant admins read subscription requests"
  on public.platform_subscription_requests;
create policy "owner and non-test tenant admins read subscription requests"
  on public.platform_subscription_requests
  for select
  to authenticated
  using (
    (select public.is_owner())
    or (
      tenant_id = (select public.current_tenant_id())
      and (select public.is_tenant_admin())
      and not (select public.is_platform_test_tenant())
    )
  );

drop policy if exists "tenant admins create own subscription requests"
  on public.platform_subscription_requests;
create policy "non-test tenant admins create own subscription requests"
  on public.platform_subscription_requests
  for insert
  to authenticated
  with check (
    not (select public.is_owner())
    and tenant_id = (select public.current_tenant_id())
    and requested_by = (select auth.uid())
    and (select public.is_tenant_admin())
    and status = 'pending'
    and not (select public.is_platform_test_tenant())
  );

drop policy if exists "owner and tenant admins read platform subscriptions"
  on public.platform_subscriptions;
create policy "owner and non-test tenant admins read platform subscriptions"
  on public.platform_subscriptions
  for select
  to authenticated
  using (
    (select public.is_owner())
    or (
      tenant_id = (select public.current_tenant_id())
      and (select public.is_tenant_admin())
      and not (select public.is_platform_test_tenant())
    )
  );

drop policy if exists "active payment methods and owner can read"
  on public.platform_payment_methods;
create policy "active payment methods and owner can read"
  on public.platform_payment_methods
  for select
  to authenticated
  using (
    (is_active and not (select public.is_platform_test_tenant()))
    or (select public.is_owner())
  );
