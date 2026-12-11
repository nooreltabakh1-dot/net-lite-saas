-- Allow only the trusted account-deletion Edge Function to remove a merchant tenant.
-- The function rejects the platform owner and requires an active tenant owner membership.
create or replace function public.delete_tenant_account_data(p_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant_id uuid;
begin
  if exists (select 1 from public.user_roles where user_id = p_user_id and role = 'owner') then
    raise exception 'Platform owner accounts cannot be deleted from merchant settings';
  end if;

  select tenant_id into v_tenant_id
  from public.tenant_memberships
  where user_id = p_user_id and role = 'owner' and status = 'active';

  if v_tenant_id is null then
    raise exception 'Only an active tenant owner can delete this account';
  end if;

  delete from public.invoice_image_cleanup_queue where tenant_id = v_tenant_id;
  delete from public.assistant_recipients where tenant_id = v_tenant_id;
  delete from public.invoice_skips where tenant_id = v_tenant_id;
  delete from public.package_history where tenant_id = v_tenant_id;
  delete from public.invoices where tenant_id = v_tenant_id;
  delete from public.whatsapp_messages where tenant_id = v_tenant_id;
  delete from public.assistant_actions where tenant_id = v_tenant_id;
  delete from public.assistant_settings where tenant_id = v_tenant_id;
  delete from public.subscriptions where tenant_id = v_tenant_id;
  delete from public.customers where tenant_id = v_tenant_id;
  delete from public.packages where tenant_id = v_tenant_id;
  delete from public.family_groups where tenant_id = v_tenant_id;
  delete from public.tenants where id = v_tenant_id;
  return v_tenant_id;
end;
$$;

revoke all on function public.delete_tenant_account_data(uuid) from public, anon, authenticated;
grant execute on function public.delete_tenant_account_data(uuid) to service_role;

drop function if exists private.delete_tenant_account_data(uuid);
drop schema if exists private;
