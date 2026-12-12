-- Harden the dedicated test-plan bypass without weakening merchant protections.
-- Only the authenticated current tenant selected by the owner can use the exception.
create or replace function public.guard_tenant_writes_for_platform_subscription()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $function$
declare
  v_tenant uuid;
  v_sub public.platform_subscriptions%rowtype;
  v_count bigint;
  v_consumes_capacity boolean := false;
begin
  if public.is_owner() then
    return coalesce(new, old);
  end if;

  v_tenant := case when tg_op = 'DELETE' then old.tenant_id else new.tenant_id end;
  if v_tenant is null then
    return coalesce(new, old);
  end if;

  if tg_table_name = 'customers' then
    if tg_op = 'INSERT' then
      v_consumes_capacity := new.status <> 'archived';
    elsif tg_op = 'UPDATE' then
      v_consumes_capacity := old.status = 'archived' and new.status <> 'archived';
    end if;

    if v_consumes_capacity then
      -- Preserve the tenant-scoped lock used by normal merchant capacity checks.
      perform pg_advisory_xact_lock(hashtextextended(v_tenant::text, 0));
    end if;
  end if;

  -- Bypass only when this row belongs to the caller's current tenant AND that
  -- tenant is the one explicitly selected by the platform owner for testing.
  if public.current_tenant_id() = v_tenant
     and exists (
       select 1
       from public.platform_release_settings s
       where s.id = true
         and s.test_tenant_id = v_tenant
     ) then
    return coalesce(new, old);
  end if;

  select *
  into v_sub
  from public.platform_subscriptions
  where tenant_id = v_tenant;

  if found and v_sub.status = 'active' and v_sub.ends_at <= now() then
    update public.platform_subscriptions
    set status = 'expired', updated_at = now()
    where tenant_id = v_tenant;
    raise exception 'انتهى اشتراك المنصة. يمكنك عرض بياناتك فقط، ولإجراء أي تعديل يرجى تجديد الاشتراك.';
  end if;

  if found and v_sub.status = 'expired' then
    raise exception 'اشتراك المنصة منتهي. يمكنك عرض بياناتك فقط، ولإجراء أي تعديل يرجى تجديد الاشتراك.';
  end if;

  if v_consumes_capacity then
    select count(*)
    into v_count
    from public.customers
    where tenant_id = v_tenant
      and status <> 'archived';

    if v_count >= coalesce(v_sub.customer_limit, 10) then
      raise exception 'وصلت للحد الأقصى للعملاء في خطتك. اختر اشتراكًا أكبر لإضافة عملاء جدد.';
    end if;
  end if;

  return coalesce(new, old);
end;
$function$;

revoke execute on function public.guard_tenant_writes_for_platform_subscription() from public, anon, authenticated;
