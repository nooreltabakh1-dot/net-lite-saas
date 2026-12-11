-- Serialize tenant writes against the deletion snapshot.
-- Writers hold a KEY SHARE lock on the tenant row; deletion takes FOR UPDATE,
-- waits for in-flight writes, snapshots Storage paths, then publishes the job.
create or replace function public.block_writes_during_tenant_deletion()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_tenant_id uuid;
begin
  if tg_op = 'DELETE' then
    v_tenant_id := old.tenant_id;
  else
    v_tenant_id := new.tenant_id;
  end if;

  if coalesce(auth.role(), '') = 'service_role' or v_tenant_id is null then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;

  -- Synchronize with begin_tenant_account_deletion's FOR UPDATE lock.
  perform 1 from public.tenants where id = v_tenant_id for key share;
  if exists (
    select 1 from public.tenant_account_deletion_jobs
    where tenant_id = v_tenant_id and status <> 'completed'
  ) then
    raise exception 'لا يمكن تعديل بيانات النشاط لأن عملية حذف الحساب قيد التنفيذ';
  end if;

  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$function$;

revoke all on function public.block_writes_during_tenant_deletion() from public, anon, authenticated;
grant execute on function public.block_writes_during_tenant_deletion() to service_role;

do $migration$
declare
  v_table record;
begin
  for v_table in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid
    where n.nspname = 'public'
      and c.relkind in ('r','p')
      and a.attname = 'tenant_id'
      and a.attnum > 0
      and not a.attisdropped
  loop
    execute format('drop trigger if exists trg_block_writes_during_tenant_deletion on public.%I', v_table.relname);
    execute format(
      'create trigger trg_block_writes_during_tenant_deletion before insert or update or delete on public.%I for each row execute function public.block_writes_during_tenant_deletion()',
      v_table.relname
    );
  end loop;
end;
$migration$;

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

  -- Wait for all in-flight tenant writes that hold KEY SHARE locks.
  perform 1 from public.tenants where id = v_tenant_id for update;
  if not found then raise exception 'Tenant not found'; end if;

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

revoke all on function public.begin_tenant_account_deletion(uuid) from public, anon, authenticated;
grant execute on function public.begin_tenant_account_deletion(uuid) to service_role;
