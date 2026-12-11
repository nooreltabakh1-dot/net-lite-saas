-- Durable, resumable merchant account deletion.
-- Jobs and storage-item paths survive tenant/user deletion so failed cleanup can resume.
create table if not exists public.tenant_account_deletion_jobs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  user_id uuid not null,
  status text not null default 'storage_pending'
    check (status in ('storage_pending','auth_pending','completed')),
  claimed_at timestamptz,
  data_deleted_at timestamptz,
  completed_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists tenant_account_deletion_one_open_job_per_user
  on public.tenant_account_deletion_jobs(user_id)
  where status <> 'completed';
create index if not exists tenant_account_deletion_jobs_status_created_idx
  on public.tenant_account_deletion_jobs(status, created_at);

create table if not exists public.tenant_account_deletion_storage_items (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.tenant_account_deletion_jobs(id) on delete cascade,
  bucket_id text not null check (bucket_id in ('invoice-images','platform-subscription-proofs')),
  object_path text not null check (length(trim(object_path)) > 0),
  created_at timestamptz not null default now(),
  unique(job_id, bucket_id, object_path)
);
create index if not exists tenant_account_deletion_storage_items_job_idx
  on public.tenant_account_deletion_storage_items(job_id, created_at, id);

alter table public.tenant_account_deletion_jobs enable row level security;
alter table public.tenant_account_deletion_storage_items enable row level security;
revoke all on public.tenant_account_deletion_jobs from public, anon, authenticated;
revoke all on public.tenant_account_deletion_storage_items from public, anon, authenticated;
grant all on public.tenant_account_deletion_jobs to service_role;
grant all on public.tenant_account_deletion_storage_items to service_role;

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

  -- Serialize concurrent starts for the same account.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  select id into v_job_id
  from public.tenant_account_deletion_jobs
  where user_id = p_user_id and status <> 'completed'
  order by created_at desc
  limit 1
  for update;
  if v_job_id is not null then
    return v_job_id;
  end if;

  select tenant_id into v_tenant_id
  from public.tenant_memberships
  where user_id = p_user_id and role = 'owner' and status = 'active'
  limit 1
  for update;
  if v_tenant_id is null then
    raise exception 'Only an active tenant owner can start account deletion';
  end if;

  -- Stop merchant access before snapshotting files, preventing new writes
  -- through the tenant context while the deletion job is in progress.
  update public.tenants
  set status = 'suspended', updated_at = now()
  where id = v_tenant_id;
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

create or replace function public.finalize_tenant_account_deletion_data(p_job_id uuid)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_job public.tenant_account_deletion_jobs%rowtype;
begin
  select * into v_job
  from public.tenant_account_deletion_jobs
  where id = p_job_id
  for update;
  if not found then raise exception 'Deletion job not found'; end if;

  if v_job.status = 'completed' or v_job.status = 'auth_pending' then
    return v_job.user_id;
  end if;

  if exists (
    select 1 from public.tenant_account_deletion_storage_items
    where job_id = p_job_id
  ) then
    raise exception 'Storage cleanup is not complete';
  end if;

  -- Existing guarded RPC removes tenant-scoped relational data atomically.
  perform public.delete_tenant_account_data(v_job.user_id);

  update public.tenant_account_deletion_jobs
  set status = 'auth_pending', data_deleted_at = now(), updated_at = now(), last_error = null
  where id = p_job_id;

  return v_job.user_id;
end;
$function$;

revoke all on function public.finalize_tenant_account_deletion_data(uuid) from public, anon, authenticated;
grant execute on function public.finalize_tenant_account_deletion_data(uuid) to service_role;

comment on table public.tenant_account_deletion_jobs is
  'Service-role-only resumable merchant account deletion state. Job rows are retained as compact completion metadata.';
comment on table public.tenant_account_deletion_storage_items is
  'Temporary per-object Storage cleanup queue for resumable merchant account deletion; rows are removed after successful Storage deletion.';
