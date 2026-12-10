drop policy if exists "active payment methods readable" on public.platform_payment_methods;
drop policy if exists "platform owner manages payment methods" on public.platform_payment_methods;
create policy "active payment methods and owner can read" on public.platform_payment_methods
for select to authenticated using (is_active or public.is_owner());
create policy "platform owner inserts payment methods" on public.platform_payment_methods
for insert to authenticated with check (public.is_owner());
create policy "platform owner updates payment methods" on public.platform_payment_methods
for update to authenticated using (public.is_owner()) with check (public.is_owner());

drop policy if exists "platform owner reads all platform subscriptions" on public.platform_subscriptions;
drop policy if exists "platform owner manages platform subscriptions" on public.platform_subscriptions;
drop policy if exists "tenant admins read own platform subscription" on public.platform_subscriptions;
create policy "owner and tenant admins read platform subscriptions" on public.platform_subscriptions
for select to authenticated using (
  public.is_owner() or (tenant_id = public.current_tenant_id() and public.is_tenant_admin())
);

drop policy if exists "platform owner reads all subscription requests" on public.platform_subscription_requests;
drop policy if exists "tenant admins read own subscription requests" on public.platform_subscription_requests;
create policy "owner and tenant admins read subscription requests" on public.platform_subscription_requests
for select to authenticated using (
  public.is_owner() or (tenant_id = public.current_tenant_id() and public.is_tenant_admin())
);

create index if not exists platform_subscription_requests_payment_method_idx
  on public.platform_subscription_requests(payment_method_id);
create index if not exists platform_subscription_requests_requested_by_idx
  on public.platform_subscription_requests(requested_by);
create index if not exists platform_subscription_requests_reviewed_by_idx
  on public.platform_subscription_requests(reviewed_by);
