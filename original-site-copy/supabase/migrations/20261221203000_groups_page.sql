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
  select g.id as group_id, g.group_number, g.name, g.my_etisalat_number, g.expiry_date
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
       c.active_count, c.member_count, c.members,
       (count(*) over ()) > (greatest(p_offset, 0) + greatest(p_limit, 1)) as has_more
from counted c
order by c.name nulls last, c.group_number
offset greatest(p_offset, 0)
limit greatest(p_limit, 1);
$$;
