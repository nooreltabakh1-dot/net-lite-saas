-- A family line is not always 200 GB, and the merchant decides how many
-- customers sit on it.
--
-- Until now the capacity was a constant in the app (200 GB) and the customer
-- count was whatever happened to be linked. Both are the merchant's numbers:
-- he types the line's capacity when he creates it, and the number of customers
-- he wants on it. The count is a limit he sets for himself, so reaching it
-- warns him and never blocks him.

alter table public.family_groups
  add column if not exists capacity_gb integer not null default 200,
  add column if not exists customer_limit integer;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'family_groups_capacity_gb_check') then
    alter table public.family_groups
      add constraint family_groups_capacity_gb_check check (capacity_gb between 1 and 100000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'family_groups_customer_limit_check') then
    alter table public.family_groups
      add constraint family_groups_customer_limit_check
      check (customer_limit is null or customer_limit between 1 and 10000);
  end if;
end $$;

-- The two numbers are saved together, after the group's own fields, so the
-- existing update_family_group (which also renames the number on every linked
-- line) keeps its single responsibility.
create or replace function public.set_family_group_limits(
  p_group_id uuid,
  p_capacity_gb integer,
  p_customer_limit integer
)
returns void
language plpgsql
security invoker
set search_path = public, auth
as $$
declare
  v_tenant_id uuid;
begin
  if auth.uid() is null then
    raise exception 'يجب تسجيل الدخول لتعديل خط العائلة';
  end if;

  v_tenant_id := public.current_tenant_id();
  if v_tenant_id is null then
    raise exception 'تعذر تحديد نشاطك الحالي';
  end if;

  if p_capacity_gb is null or p_capacity_gb < 1 then
    raise exception 'سعة الخط يجب أن تكون رقماً أكبر من صفر';
  end if;

  if p_customer_limit is not null and p_customer_limit < 1 then
    raise exception 'عدد العملاء على الخط يجب أن يكون رقماً أكبر من صفر';
  end if;

  update public.family_groups
     set capacity_gb = p_capacity_gb,
         customer_limit = p_customer_limit
   where id = p_group_id
     and tenant_id = v_tenant_id;

  if not found then
    raise exception 'خط العائلة غير موجود أو ليس تابعًا لنشاطك';
  end if;
end;
$$;

revoke all on function public.set_family_group_limits(uuid, integer, integer) from public, anon;
grant execute on function public.set_family_group_limits(uuid, integer, integer) to authenticated;

-- The groups page carries both numbers so the card can show the line's own
-- capacity and how full it is. The OUT columns change, so the old signature
-- has to go first.
drop function if exists public.groups_page(text, text, integer, integer);

create or replace function public.groups_page(
  p_tab text default 'all',
  p_search text default null,
  p_limit integer default 24,
  p_offset integer default 0
)
returns table (
  group_id uuid,
  group_number text,
  name text,
  my_etisalat_number text,
  expiry_date date,
  capacity_gb integer,
  customer_limit integer,
  active_count integer,
  member_count integer,
  members jsonb,
  has_more boolean
)
language sql
stable
security invoker
set search_path to 'public'
as $$
with scoped as (
  select g.id as group_id, g.group_number, g.name, g.my_etisalat_number, g.expiry_date,
         g.capacity_gb, g.customer_limit
  from public.family_groups g
  where g.tenant_id = public.current_tenant_id()
),
members as (
  select
    trim(s.family_number) as group_number,
    jsonb_agg(jsonb_build_object(
      'customer_id', c.id,
      'customer_name', c.name,
      'customer_status', c.status,
      'whatsapp_number', c.whatsapp_number,
      'status', s.status,
      'renewal_day', s.renewal_day,
      'package_type', s.package_type,
      'size_gb', s.size_gb,
      'activation_number', s.activation_number,
      'line_number', s.line_number
    ) order by c.name) as items
  from public.subscriptions s
  join public.customers c on c.id = s.customer_id and c.tenant_id = s.tenant_id
  where s.tenant_id = public.current_tenant_id() and coalesce(trim(s.family_number), '') <> ''
  group by 1
),
joined as (
  select s.group_id, s.group_number, s.name, s.my_etisalat_number, s.expiry_date,
         s.capacity_gb, s.customer_limit,
         coalesce(m.items, '[]'::jsonb) as members
  from scoped s
  left join members m on m.group_number = s.group_number
),
filtered as (
  select j.* from joined j
  where (
      coalesce(p_tab, 'all') = 'all'
      or (p_tab = 'd1' and exists (select 1 from jsonb_array_elements(j.members) e where e->>'status' = 'active' and (e->>'renewal_day')::int = 1))
      or (p_tab = 'd15' and exists (select 1 from jsonb_array_elements(j.members) e where e->>'status' = 'active' and (e->>'renewal_day')::int = 15))
    )
    and (
      coalesce(public.nl_normalize_query(p_search), '') = ''
      or public.nl_normalize_query(j.group_number) like '%' || public.nl_normalize_query(p_search) || '%'
      or public.nl_normalize_query(j.name) like '%' || public.nl_normalize_query(p_search) || '%'
      or exists (
        select 1 from jsonb_array_elements(j.members) e
        where public.nl_normalize_query(coalesce(e->>'customer_name', '')) like '%' || public.nl_normalize_query(p_search) || '%'
           or public.nl_normalize_query(coalesce(e->>'activation_number', '')) like '%' || public.nl_normalize_query(p_search) || '%'
           or public.nl_normalize_query(coalesce(e->>'whatsapp_number', '')) like '%' || public.nl_normalize_query(p_search) || '%'
      )
    )
),
counted as (
  select f.*,
    (select count(*) from jsonb_array_elements(f.members) e where e->>'status' = 'active' and coalesce(e->>'customer_status', '') <> 'archived')::int as active_count,
    (select count(*) from jsonb_array_elements(f.members))::int as member_count
  from filtered f
)
select c.group_id, c.group_number, c.name, c.my_etisalat_number, c.expiry_date,
       c.capacity_gb, c.customer_limit,
       c.active_count, c.member_count, c.members,
       (count(*) over ()) > (greatest(p_offset, 0) + greatest(p_limit, 1)) as has_more
from counted c
order by c.name nulls last, c.group_number
offset greatest(p_offset, 0)
limit greatest(p_limit, 1);
$$;

-- The pickers get the same two numbers, so the add-customer form can tell the
-- merchant the line is full before he saves.
CREATE OR REPLACE FUNCTION public.family_group_directory(p_tenant_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE result jsonb;
BEGIN
  IF p_tenant_id IS DISTINCT FROM public.current_tenant_id() THEN
    RAISE EXCEPTION 'Tenant scope mismatch' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'group_number', g.group_number,
           'name', g.name,
           'kind', g.kind,
           'active_lines', coalesce(u.active_lines, 0),
           'allocated_gb', coalesce(u.allocated_gb, 0),
           'capacity_gb', g.capacity_gb,
           'customer_limit', g.customer_limit
         ) ORDER BY g.group_number), '[]'::jsonb)
  INTO result
  FROM public.family_groups g
  LEFT JOIN (
    -- The count is everyone on the line who is not archived (a reserved
    -- customer still occupies a place), while the data figure only counts
    -- customers who are actually active, the same way the line's page does.
    SELECT s.family_number,
           count(*) FILTER (WHERE c.status <> 'archived') AS active_lines,
           sum(greatest(0, coalesce(s.size_gb, 0))) FILTER (WHERE c.status = 'active') AS allocated_gb
    FROM public.subscriptions s
    JOIN public.customers c ON c.tenant_id = s.tenant_id AND c.id = s.customer_id
    WHERE s.tenant_id = p_tenant_id
      AND coalesce(s.family_number, '') <> ''
      AND s.status = 'active'
      AND s.package_type <> 'air'
    GROUP BY s.family_number
  ) u ON u.family_number = g.group_number
  WHERE g.tenant_id = p_tenant_id;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.family_group_directory(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.family_group_directory(uuid) TO authenticated;
