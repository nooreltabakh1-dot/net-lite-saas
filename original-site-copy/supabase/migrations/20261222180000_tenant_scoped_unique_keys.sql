-- Unique business keys are per tenant, not global.
--
-- invoices.invoice_number and the legacy_id import keys were unique across the
-- whole table, so one merchant's rows could collide with another merchant's: a
-- restore aborted on an invoice number that belonged to a different merchant, and
-- a legacy id from one backup could not be imported next to the same id in another
-- tenant. The importers already look up by tenant_id + key, so the constraints now
-- match the lookups.
--
-- Generated invoice numbers keep their shape: invoices_defaults() still builds
-- NL-YYYYMM-<nextval(public.invoice_seq)> from the same global sequence.

-- 1. Pre-flight: refuse to run if a tenant already holds duplicates.
do $$
declare
  v_dupes text;
begin
  select string_agg(x, '; ')
    into v_dupes
  from (
    select format('invoices.invoice_number tenant %s / %s', tenant_id, invoice_number) as x
      from public.invoices
     group by tenant_id, invoice_number
    having count(*) > 1
    union all
    select format('invoices.legacy_id tenant %s / %s', tenant_id, legacy_id)
      from public.invoices
     where legacy_id is not null
     group by tenant_id, legacy_id
    having count(*) > 1
    union all
    select format('customers.legacy_id tenant %s / %s', tenant_id, legacy_id)
      from public.customers
     where legacy_id is not null
     group by tenant_id, legacy_id
    having count(*) > 1
    union all
    select format('subscriptions.legacy_id tenant %s / %s', tenant_id, legacy_id)
      from public.subscriptions
     where legacy_id is not null
     group by tenant_id, legacy_id
    having count(*) > 1
    union all
    select format('packages.legacy_id tenant %s / %s', tenant_id, legacy_id)
      from public.packages
     where legacy_id is not null
     group by tenant_id, legacy_id
    having count(*) > 1
    union all
    select format('family_groups.legacy_id tenant %s / %s', tenant_id, legacy_id)
      from public.family_groups
     where legacy_id is not null
     group by tenant_id, legacy_id
    having count(*) > 1
  ) d;

  if v_dupes is not null then
    raise exception 'per-tenant duplicates already present: %', v_dupes;
  end if;
end $$;

-- 2. Drop the global uniques.
alter table public.invoices        drop constraint if exists invoices_invoice_number_key;
alter table public.invoices        drop constraint if exists invoices_legacy_id_key;
alter table public.customers       drop constraint if exists customers_legacy_id_key;
alter table public.subscriptions   drop constraint if exists subscriptions_legacy_id_key;
alter table public.packages        drop constraint if exists packages_legacy_id_key;
alter table public.family_groups   drop constraint if exists family_groups_legacy_id_key;

-- 3. Add the per-tenant uniques.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.invoices'::regclass and conname = 'invoices_tenant_invoice_number_key'
  ) then
    alter table public.invoices
      add constraint invoices_tenant_invoice_number_key unique (tenant_id, invoice_number);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.invoices'::regclass and conname = 'invoices_tenant_legacy_id_key'
  ) then
    alter table public.invoices
      add constraint invoices_tenant_legacy_id_key unique (tenant_id, legacy_id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.customers'::regclass and conname = 'customers_tenant_legacy_id_key'
  ) then
    alter table public.customers
      add constraint customers_tenant_legacy_id_key unique (tenant_id, legacy_id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.subscriptions'::regclass and conname = 'subscriptions_tenant_legacy_id_key'
  ) then
    alter table public.subscriptions
      add constraint subscriptions_tenant_legacy_id_key unique (tenant_id, legacy_id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.packages'::regclass and conname = 'packages_tenant_legacy_id_key'
  ) then
    alter table public.packages
      add constraint packages_tenant_legacy_id_key unique (tenant_id, legacy_id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.family_groups'::regclass and conname = 'family_groups_tenant_legacy_id_key'
  ) then
    alter table public.family_groups
      add constraint family_groups_tenant_legacy_id_key unique (tenant_id, legacy_id);
  end if;
end $$;
