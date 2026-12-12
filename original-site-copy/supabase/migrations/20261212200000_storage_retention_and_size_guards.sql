-- Bound high-churn storage while preserving each merchant's tenant isolation.
-- Preserve booking duplicate protection without keeping an unbounded message log.
-- One compact SHA-256 marker per customer is state, not a message-history record.
create table if not exists public.whatsapp_booking_dedup (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  body_hash text not null check (length(body_hash) = 64),
  sent_at timestamptz not null default now(),
  primary key (tenant_id, customer_id)
);

alter table public.whatsapp_booking_dedup enable row level security;
drop policy if exists whatsapp_booking_dedup_select_own on public.whatsapp_booking_dedup;
create policy whatsapp_booking_dedup_select_own
  on public.whatsapp_booking_dedup for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.is_tenant_admin());
drop policy if exists whatsapp_booking_dedup_insert_own on public.whatsapp_booking_dedup;
create policy whatsapp_booking_dedup_insert_own
  on public.whatsapp_booking_dedup for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.is_tenant_admin());
drop policy if exists whatsapp_booking_dedup_update_own on public.whatsapp_booking_dedup;
create policy whatsapp_booking_dedup_update_own
  on public.whatsapp_booking_dedup for update to authenticated
  using (tenant_id = public.current_tenant_id() and public.is_tenant_admin())
  with check (tenant_id = public.current_tenant_id() and public.is_tenant_admin());
grant select, insert, update on public.whatsapp_booking_dedup to authenticated;

-- Backfill compact markers before trimming older booking message rows.
insert into public.whatsapp_booking_dedup (tenant_id, customer_id, body_hash, sent_at)
select distinct on (tenant_id, customer_id)
  tenant_id,
  customer_id,
  encode(extensions.digest(convert_to(body, 'UTF8'), 'sha256'), 'hex'),
  created_at
from public.whatsapp_messages
where kind = 'booking' and status = 'sent' and customer_id is not null
order by tenant_id, customer_id, created_at desc, id desc
on conflict (tenant_id, customer_id) do update
set body_hash = excluded.body_hash, sent_at = excluded.sent_at
where excluded.sent_at > public.whatsapp_booking_dedup.sent_at;

-- WhatsApp keeps the five newest completed log entries per tenant. Fresh booking
-- claims are temporarily exempt so concurrent sends can still detect duplicates.
create or replace function public.retain_latest_whatsapp_message_logs()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.error = 'BOOKING_SENDING' and new.status = 'failed' then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(new.tenant_id::text, 0));

  with eligible as (
    select id
    from public.whatsapp_messages
    where tenant_id = new.tenant_id
      and not (status = 'failed' and error = 'BOOKING_SENDING'
               and created_at >= now() - interval '15 minutes')
  ), keep_rows as (
    select m.id
    from public.whatsapp_messages m
    join eligible e on e.id = m.id
    order by m.created_at desc, m.id desc
    limit 5
  )
  delete from public.whatsapp_messages m
  where m.tenant_id = new.tenant_id
    and m.id in (select id from eligible)
    and m.id not in (select id from keep_rows);

  return new;
end;
$$;

revoke all on function public.retain_latest_whatsapp_message_logs() from public, anon, authenticated;

drop trigger if exists whatsapp_messages_keep_latest_five on public.whatsapp_messages;
create trigger whatsapp_messages_keep_latest_five
after insert or update of status, error on public.whatsapp_messages
for each row execute function public.retain_latest_whatsapp_message_logs();

-- Apply the same retention rule to existing rows at migration time.
with ranked as (
  select id, row_number() over (
    partition by tenant_id order by created_at desc, id desc
  ) as position
  from public.whatsapp_messages
)
delete from public.whatsapp_messages m
using ranked r
where m.id = r.id and r.position > 5
  and not (m.status = 'failed' and m.error = 'BOOKING_SENDING'
           and m.created_at >= now() - interval '15 minutes');

-- Keep assistant thread JSON bounded at the database boundary, not only in UI code.
alter table public.tenant_assistant_threads
  drop constraint if exists tenant_assistant_threads_contents_array,
  add constraint tenant_assistant_threads_contents_array
    check (
      jsonb_typeof(contents) = 'array'
      and jsonb_array_length(contents) <= 200
      and octet_length(contents::text) <= 65536
    ),
  add constraint tenant_assistant_threads_messages_size
    check (octet_length(messages::text) <= 131072);

create or replace function public.save_tenant_assistant_thread(
  p_thread_id uuid,
  p_title text,
  p_messages jsonb,
  p_contents jsonb
)
returns void
language plpgsql
security invoker
set search_path = public
as $func$
declare
  v_tenant_id uuid;
begin
  if auth.uid() is null or not public.is_tenant_admin() then
    raise exception 'not authorized';
  end if;

  v_tenant_id := public.current_tenant_id();
  if v_tenant_id is null then
    raise exception 'tenant unavailable';
  end if;

  if jsonb_typeof(p_messages) <> 'array'
     or jsonb_array_length(p_messages) > 20
     or octet_length(p_messages::text) > 131072 then
    raise exception 'conversation message limit exceeded';
  end if;

  if jsonb_typeof(p_contents) <> 'array'
     or jsonb_array_length(p_contents) > 200
     or octet_length(p_contents::text) > 65536 then
    raise exception 'conversation contents limit exceeded';
  end if;

  insert into public.tenant_assistant_threads (
    tenant_id, owner_id, thread_id, title, messages, contents, updated_at
  )
  values (
    v_tenant_id, auth.uid(), p_thread_id,
    left(coalesce(nullif(p_title, ''), 'محادثة جديدة'), 200),
    p_messages, p_contents, now()
  )
  on conflict (tenant_id, owner_id, thread_id)
  do update set
    title = excluded.title,
    messages = excluded.messages,
    contents = excluded.contents,
    updated_at = now();

  delete from public.tenant_assistant_threads
  where tenant_id = v_tenant_id
    and owner_id = auth.uid()
    and id not in (
      select id
      from public.tenant_assistant_threads
      where tenant_id = v_tenant_id and owner_id = auth.uid()
      order by updated_at desc, id desc
      limit 2
    );
end;
$func$;

revoke all on function public.save_tenant_assistant_thread(uuid, text, jsonb, jsonb) from public, anon;
grant execute on function public.save_tenant_assistant_thread(uuid, text, jsonb, jsonb) to authenticated;
