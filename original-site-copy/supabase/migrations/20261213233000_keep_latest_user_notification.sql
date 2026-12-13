-- Keep only the newest visible notification per recipient/account scope.
-- Preserve event idempotency keys and never delete a notification while its
-- Push delivery is still eligible for retry.

create table if not exists public.user_notification_event_keys (
  recipient_user_id uuid not null,
  category text not null,
  event_id text not null,
  created_at timestamptz not null default now(),
  primary key (recipient_user_id, category, event_id)
);

alter table public.user_notification_event_keys enable row level security;
revoke all on public.user_notification_event_keys from public, anon, authenticated;
grant all on public.user_notification_event_keys to service_role;

insert into public.user_notification_event_keys (recipient_user_id, category, event_id, created_at)
select recipient_user_id, category, payload ->> 'eventId', min(created_at)
from public.user_notifications
where payload ? 'eventId'
  and jsonb_typeof(payload -> 'eventId') = 'string'
group by recipient_user_id, category, payload ->> 'eventId'
on conflict do nothing;

create or replace function public.preserve_user_notification_event_key()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  v_event_id text;
begin
  if tg_op = 'DELETE' then
    if jsonb_typeof(old.payload -> 'eventId') = 'string' then
      insert into public.user_notification_event_keys (recipient_user_id, category, event_id, created_at)
      values (old.recipient_user_id, old.category, old.payload ->> 'eventId', old.created_at)
      on conflict do nothing;
    end if;
    return old;
  end if;

  if jsonb_typeof(new.payload -> 'eventId') = 'string' then
    v_event_id := new.payload ->> 'eventId';
    insert into public.user_notification_event_keys (recipient_user_id, category, event_id, created_at)
    values (new.recipient_user_id, new.category, v_event_id, new.created_at)
    on conflict do nothing;
    if not found then
      raise unique_violation using message = 'Duplicate user notification event';
    end if;
  end if;
  return new;
end;
$function$;

revoke all on function public.preserve_user_notification_event_key() from public, anon, authenticated;

drop trigger if exists user_notifications_preserve_event_key on public.user_notifications;
create trigger user_notifications_preserve_event_key
before insert or delete on public.user_notifications
for each row execute function public.preserve_user_notification_event_key();

create or replace function public.prune_user_notification_history()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  v_latest_id uuid;
begin
  select id
    into v_latest_id
  from public.user_notifications
  where recipient_user_id = new.recipient_user_id
    and tenant_id is not distinct from new.tenant_id
    and audience = new.audience
  order by created_at desc, id desc
  limit 1;

  delete from public.user_notifications old_row
  where old_row.recipient_user_id = new.recipient_user_id
    and old_row.tenant_id is not distinct from new.tenant_id
    and old_row.audience = new.audience
    and old_row.id <> v_latest_id
    and (
      old_row.push_sent_at is not null
      or old_row.payload ? 'pushSentAt'
      or (
        old_row.created_at <= now() - interval '24 hours'
        and (old_row.push_attempt_count >= 5 or old_row.push_next_attempt_at is null)
      )
    );

  return new;
end;
$function$;

revoke all on function public.prune_user_notification_history() from public, anon, authenticated;

drop trigger if exists user_notifications_prune_history on public.user_notifications;
create trigger user_notifications_prune_history
after insert or update of push_sent_at, push_attempt_count, push_next_attempt_at
on public.user_notifications
for each row execute function public.prune_user_notification_history();

-- Apply the same retention rule to existing rows. Pending rows inside the
-- 24-hour recovery window are retained so they can still reach the device.
with ranked as (
  select
    id,
    row_number() over (
      partition by recipient_user_id, tenant_id, audience
      order by created_at desc, id desc
    ) as position
  from public.user_notifications
)
delete from public.user_notifications old_row
using ranked
where old_row.id = ranked.id
  and ranked.position > 1
  and (
    old_row.push_sent_at is not null
    or old_row.payload ? 'pushSentAt'
    or (
      old_row.created_at <= now() - interval '24 hours'
      and (old_row.push_attempt_count >= 5 or old_row.push_next_attempt_at is null)
    )
  );
