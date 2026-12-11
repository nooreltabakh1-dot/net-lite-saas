-- Keep merchant workspace access closed during deletion without mislabeling
-- a user-requested deletion as an administrative suspension.
create or replace function public.begin_tenant_account_deletion(p_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_tenant_id uuid;
  v_job_id uuid;
begin
  if exists (
    select 1 from public.user_roles
    where user_id = p_user_id and role = 'owner'
  ) then
    raise exception 'Platform owner accounts cannot be deleted from merchant settings';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  select id into v_job_id
  from public.tenant_account_deletion_jobs
  where user_id = p_user_id and status <> 'completed'
  order by created_at desc
  limit 1
  for update;
  if v_job_id is not null then return v_job_id; end if;

  select tenant_id into v_tenant_id
  from public.tenant_memberships
  where user_id = p_user_id and role = 'owner' and status = 'active'
  limit 1
  for update;
  if v_tenant_id is null then
    raise exception 'Only an active tenant owner can start account deletion';
  end if;

  insert into public.tenant_account_deletion_jobs(tenant_id, user_id)
  values (v_tenant_id, p_user_id)
  returning id into v_job_id;

  insert into public.tenant_account_deletion_storage_items(job_id, bucket_id, object_path)
  select v_job_id, 'invoice-images', paths.path
  from (
    select image_path as path from public.invoices
      where tenant_id = v_tenant_id and image_path is not null and length(trim(image_path)) > 0
    union
    select path from public.invoice_image_cleanup_queue
      where tenant_id = v_tenant_id and length(trim(path)) > 0
  ) paths
  on conflict (job_id, bucket_id, object_path) do nothing;

  insert into public.tenant_account_deletion_storage_items(job_id, bucket_id, object_path)
  select v_job_id, 'platform-subscription-proofs', proof_path
  from public.platform_subscription_requests
  where tenant_id = v_tenant_id and proof_path is not null and length(trim(proof_path)) > 0
  on conflict (job_id, bucket_id, object_path) do nothing;

  return v_job_id;
end;
$function$;

create or replace function public.current_tenant_id()
returns uuid
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $function$
  select tm.tenant_id
  from public.tenant_memberships tm
  join public.tenants t on t.id = tm.tenant_id
  where tm.user_id = auth.uid()
    and not public.is_owner()
    and tm.status = 'active'
    and t.status = 'active'
    and not exists (
      select 1 from public.tenant_account_deletion_jobs j
      where j.user_id = tm.user_id and j.status <> 'completed'
    )
  limit 1
$function$;

create or replace function public.current_user_tenant_deletion_status()
returns text
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $function$
  select j.status
  from public.tenant_account_deletion_jobs j
  where j.user_id = auth.uid()
    and j.status <> 'completed'
  order by j.created_at desc
  limit 1
$function$;

revoke all on function public.begin_tenant_account_deletion(uuid) from public, anon, authenticated;
grant execute on function public.begin_tenant_account_deletion(uuid) to service_role;
revoke all on function public.current_tenant_id() from public, anon;
grant execute on function public.current_tenant_id() to authenticated, service_role;
revoke all on function public.current_user_tenant_deletion_status() from public, anon;
grant execute on function public.current_user_tenant_deletion_status() to authenticated;
