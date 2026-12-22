-- Family group numbers are unique per merchant (tenant), not globally.
--
-- The old global constraint (family_groups_group_number_key UNIQUE (group_number))
-- meant one merchant could not register a number that another merchant already
-- held, which blocked legitimate numbers. The number now has to be unique only
-- inside the tenant that owns it.
--
-- The migration is idempotent and safe on a populated table: it refuses to run
-- if the table already holds duplicates inside one tenant (it cannot while the
-- global constraint is in place), and it only adds the new constraint when it
-- is missing.

-- 1. Pre-flight: no (tenant_id, group_number) duplicates may exist.
do $$
declare
  v_dupes text;
begin
  select string_agg(format('tenant %s / %s (%s rows)', tenant_id, group_number, n), '; ')
    into v_dupes
  from (
    select tenant_id, group_number, count(*) as n
    from public.family_groups
    group by tenant_id, group_number
    having count(*) > 1
  ) d;

  if v_dupes is not null then
    raise exception 'family_groups already holds duplicate (tenant_id, group_number) rows: %', v_dupes;
  end if;
end $$;

-- 2. Drop the global unique constraint.
alter table public.family_groups
  drop constraint if exists family_groups_group_number_key;

-- 3. Add the per-tenant unique constraint.
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.family_groups'::regclass
      and conname = 'family_groups_tenant_group_number_key'
  ) then
    alter table public.family_groups
      add constraint family_groups_tenant_group_number_key unique (tenant_id, group_number);
  end if;
end $$;

-- 4. The subscription trigger auto-creates a family group. It used the global
--    constraint as its conflict target, which no longer exists; it also relied
--    on the column default for tenant_id instead of the row it came from.
create or replace function public.subs_ensure_group()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if coalesce(trim(new.family_number), '') <> '' then
    insert into public.family_groups(tenant_id, group_number)
    values (new.tenant_id, trim(new.family_number))
    on conflict (tenant_id, group_number) do nothing;
  end if;
  return new;
end;
$function$;

-- 5. Renaming a group must only refuse a duplicate inside the caller's tenant.
create or replace function public.update_family_group(
  p_group_id uuid,
  p_group_number text,
  p_name text,
  p_kind text,
  p_expiry_date date,
  p_my_etisalat_number text,
  p_notes text
)
returns integer
language plpgsql
security invoker
set search_path = public, auth
as $$
declare
  v_tenant_id uuid;
  v_old_number text;
  v_updated_lines integer := 0;
begin
  if auth.uid() is null then
    raise exception 'يجب تسجيل الدخول لتعديل خط العائلة';
  end if;

  v_tenant_id := public.current_tenant_id();
  if v_tenant_id is null then
    raise exception 'تعذر تحديد نشاطك الحالي';
  end if;

  if nullif(btrim(coalesce(p_group_number, '')), '') is null then
    raise exception 'رقم خط العائلة مطلوب';
  end if;

  select fg.group_number
    into v_old_number
    from public.family_groups fg
   where fg.id = p_group_id
     and fg.tenant_id = v_tenant_id
   for update;

  if not found then
    raise exception 'خط العائلة غير موجود أو ليس تابعًا لنشاطك';
  end if;

  if exists (
    select 1
      from public.family_groups fg
     where fg.tenant_id = v_tenant_id
       and fg.group_number = btrim(p_group_number)
       and fg.id <> p_group_id
  ) then
    raise exception 'رقم خط العائلة مستخدم بالفعل في مجموعة أخرى';
  end if;

  update public.family_groups
     set group_number = btrim(p_group_number),
         name = coalesce(p_name, ''),
         kind = coalesce(p_kind, 'family'),
         expiry_date = p_expiry_date,
         my_etisalat_number = nullif(btrim(coalesce(p_my_etisalat_number, '')), ''),
         notes = coalesce(p_notes, '')
   where id = p_group_id
     and tenant_id = v_tenant_id;

  update public.subscriptions
     set family_number = btrim(p_group_number)
   where tenant_id = v_tenant_id
     and family_number = v_old_number;

  get diagnostics v_updated_lines = row_count;
  return v_updated_lines;
end;
$$;

revoke all on function public.update_family_group(uuid, text, text, text, date, text, text) from public, anon;
grant execute on function public.update_family_group(uuid, text, text, text, date, text, text) to authenticated;
