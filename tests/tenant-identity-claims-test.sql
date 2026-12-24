-- Tenant identity claims: fixtures plus assertions. Every assertion raises, so
-- a failure fails the workflow run.
\set ON_ERROR_STOP on

create table if not exists public.tenant_user_context (
  user_id uuid primary key,
  active_tenant_id uuid
);

-- The real table carries the write time; set_current_tenant() stamps it.
alter table public.tenant_user_context
  add column if not exists updated_at timestamptz not null default now();

create table if not exists public.tenant_account_deletion_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  status text not null
);

insert into public.tenants (id, name, slug, status, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'Tenant A', 'tenant-a', 'active', now(), now()),
  ('22222222-2222-4222-8222-222222222222', 'Tenant B', 'tenant-b', 'active', now(), now());

insert into public.tenant_memberships (id, tenant_id, user_id, role, status, created_at) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-00000000000a', 'admin', 'active', now()),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '22222222-2222-4222-8222-222222222222', 'b0000000-0000-4000-8000-00000000000b', 'admin', 'active', now());

insert into public.tenant_user_context (user_id, active_tenant_id) values
  ('a0000000-0000-4000-8000-00000000000a', '11111111-1111-4111-8111-111111111111'),
  ('b0000000-0000-4000-8000-00000000000b', '22222222-2222-4222-8222-222222222222');

insert into public.customers (id, name, whatsapp_number, renewal_number, notes, status, is_vip, auto_invoice, created_at, updated_at, tenant_id) values
  (gen_random_uuid(), 'Customer of A', '1000000001', '1', '', 'active', false, false, now(), now(), '11111111-1111-4111-8111-111111111111'),
  (gen_random_uuid(), 'Customer of B', '1000000002', '2', '', 'active', false, false, now(), now(), '22222222-2222-4222-8222-222222222222');


-- 1. A token carrying the right tenant and the current epoch resolves without the
--    live derivation.
select set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-00000000000a', false);
select set_config('request.jwt.claims', jsonb_build_object(
  'sub', 'a0000000-0000-4000-8000-00000000000a',
  'app_tenant_id', '11111111-1111-4111-8111-111111111111',
  'app_tenant_epoch', public.tenant_access_epoch_of('a0000000-0000-4000-8000-00000000000a')
)::text, false);

do $$
begin
  if public.current_tenant_id() is distinct from '11111111-1111-4111-8111-111111111111'::uuid then
    raise exception 'claim fast path returned % instead of tenant A', public.current_tenant_id();
  end if;
end $$;

-- 2. A claim naming another tenant with a stale epoch is ignored: the live
--    derivation wins, so a forged or outdated claim cannot move a merchant.
select set_config('request.jwt.claims', jsonb_build_object(
  'sub', 'a0000000-0000-4000-8000-00000000000a',
  'app_tenant_id', '22222222-2222-4222-8222-222222222222',
  'app_tenant_epoch', 999
)::text, false);

do $$
begin
  if public.current_tenant_id() is distinct from '11111111-1111-4111-8111-111111111111'::uuid then
    raise exception 'stale claim was trusted: got %', public.current_tenant_id();
  end if;
end $$;

-- 3. Row-level security still scopes reads to the resolved tenant.
set role authenticated;
do $$
declare v_count int;
begin
  select count(*) into v_count from public.customers;
  if v_count <> 1 then
    raise exception 'merchant A sees % customer rows, expected 1', v_count;
  end if;
end $$;
reset role;

-- 4. Suspending the membership bumps the epoch, and the very next statement with
--    the old token resolves to no tenant at all.
update public.tenant_memberships
   set status = 'suspended'
 where user_id = 'a0000000-0000-4000-8000-00000000000a';

do $$
declare v_epoch bigint;
begin
  v_epoch := public.tenant_access_epoch_of('a0000000-0000-4000-8000-00000000000a');
  if v_epoch < 1 then
    raise exception 'suspending a membership did not bump the epoch (got %)', v_epoch;
  end if;
end $$;

select set_config('request.jwt.claims', jsonb_build_object(
  'sub', 'a0000000-0000-4000-8000-00000000000a',
  'app_tenant_id', '11111111-1111-4111-8111-111111111111',
  'app_tenant_epoch', 0
)::text, false);

do $$
begin
  if public.current_tenant_id() is not null then
    raise exception 'a suspended merchant still resolves to tenant %', public.current_tenant_id();
  end if;
end $$;

-- 5. Restoring the membership brings the merchant back, with a fresh epoch.
update public.tenant_memberships
   set status = 'active'
 where user_id = 'a0000000-0000-4000-8000-00000000000a';

do $$
begin
  if public.current_tenant_id() is distinct from '11111111-1111-4111-8111-111111111111'::uuid then
    raise exception 'restored merchant resolved to %', public.current_tenant_id();
  end if;
end $$;

-- 6. The auth hook mints the same identity the app would derive.
do $$
declare v_claim jsonb;
begin
  v_claim := public.custom_access_token_hook(jsonb_build_object(
    'user_id', 'b0000000-0000-4000-8000-00000000000b',
    'claims', '{}'::jsonb
  ));
  if (v_claim -> 'claims' ->> 'app_tenant_id') is distinct from '22222222-2222-4222-8222-222222222222' then
    raise exception 'hook returned tenant %', v_claim -> 'claims' ->> 'app_tenant_id';
  end if;
  if (v_claim -> 'claims' ->> 'app_tenant_epoch') is null then
    raise exception 'hook returned no epoch';
  end if;
end $$;

-- 7. Switching section moves the merchant even while the browser still holds a
--    token naming the previous section. set_current_tenant bumps the epoch, so
--    that token's claim stops being trusted and the row it just wrote wins.
-- Production dropped the one-section-per-user constraint when dual activity
-- sections shipped; the baseline snapshot this test starts from predates that.
alter table public.tenant_memberships drop constraint if exists tenant_memberships_user_id_key;

insert into public.tenant_memberships (id, tenant_id, user_id, role, status, created_at) values
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '22222222-2222-4222-8222-222222222222', 'a0000000-0000-4000-8000-00000000000a', 'admin', 'active', now())
on conflict do nothing;

select set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-00000000000a', false);
select set_config('request.jwt.claims', jsonb_build_object(
  'sub', 'a0000000-0000-4000-8000-00000000000a',
  'app_tenant_id', '11111111-1111-4111-8111-111111111111',
  'app_tenant_epoch', public.tenant_access_epoch_of('a0000000-0000-4000-8000-00000000000a')
)::text, false);

do $$
begin
  if public.current_tenant_id() is distinct from '11111111-1111-4111-8111-111111111111'::uuid then
    raise exception 'before the switch the token resolved to %', public.current_tenant_id();
  end if;
end $$;

select public.set_current_tenant('22222222-2222-4222-8222-222222222222');

do $$
begin
  if public.current_tenant_id() is distinct from '22222222-2222-4222-8222-222222222222'::uuid then
    raise exception 'after switching section the same token still resolved to %', public.current_tenant_id();
  end if;
end $$;

select 'tenant identity claim assertions passed' as result;
