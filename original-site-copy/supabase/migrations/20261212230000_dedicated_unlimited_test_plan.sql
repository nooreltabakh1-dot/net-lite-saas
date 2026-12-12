-- Dedicated unlimited plan for the single platform test tenant.
-- The test tenant is resolved only from the owner-controlled release setting.
create or replace function public.is_platform_test_tenant()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and public.current_tenant_id() is not null
    and exists (
      select 1
      from public.platform_release_settings s
      where s.id = true
        and s.test_tenant_id = public.current_tenant_id()
    );
$$;

revoke all on function public.is_platform_test_tenant() from public, anon;
grant execute on function public.is_platform_test_tenant() to authenticated;

create or replace function public.guard_tenant_writes_for_platform_subscription()
returns trigger language plpgsql security definer set search_path = public, auth as $$
declare
  v_tenant uuid;
  v_sub public.platform_subscriptions%rowtype;
  v_count bigint;
begin
  if public.is_owner() then return coalesce(new, old); end if;
  v_tenant := case when tg_op = 'DELETE' then old.tenant_id else new.tenant_id end;
  if v_tenant is null then return coalesce(new, old); end if;

  -- The dedicated platform test tenant has no merchant subscription or customer cap.
  if exists (select 1 from public.platform_release_settings s where s.id = true and s.test_tenant_id = v_tenant) then
    return coalesce(new, old);
  end if;

  select * into v_sub from public.platform_subscriptions where tenant_id = v_tenant;
  if found and v_sub.status = 'active' and v_sub.ends_at <= now() then
    update public.platform_subscriptions set status = 'expired', updated_at = now() where tenant_id = v_tenant;
    raise exception 'انتهى اشتراك المنصة. يمكنك عرض بياناتك فقط، ولإجراء أي تعديل يرجى تجديد الاشتراك.';
  end if;
  if found and v_sub.status = 'expired' then
    raise exception 'اشتراك المنصة منتهي. يمكنك عرض بياناتك فقط، ولإجراء أي تعديل يرجى تجديد الاشتراك.';
  end if;
  if tg_table_name = 'customers' then
    if tg_op = 'INSERT' and new.status <> 'archived' then
      select count(*) into v_count from public.customers where tenant_id = v_tenant and status <> 'archived';
      if v_count >= coalesce(v_sub.customer_limit, 10) then
        raise exception 'وصلت للحد الأقصى للعملاء في خطتك. اختر اشتراكًا أكبر لإضافة عملاء جدد.';
      end if;
    elsif tg_op = 'UPDATE' and old.status = 'archived' and new.status <> 'archived' then
      select count(*) into v_count from public.customers where tenant_id = v_tenant and status <> 'archived';
      if v_count >= coalesce(v_sub.customer_limit, 10) then
        raise exception 'وصلت للحد الأقصى للعملاء في خطتك. اختر اشتراكًا أكبر لإضافة عملاء جدد.';
      end if;
    end if;
  end if;
  return coalesce(new, old);
end $$;

revoke execute on function public.guard_tenant_writes_for_platform_subscription() from public, anon, authenticated;
