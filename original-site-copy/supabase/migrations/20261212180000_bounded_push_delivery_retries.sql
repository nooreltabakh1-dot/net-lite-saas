-- Bounded automatic retries for important Push notifications.
-- A notification gets at most five total delivery attempts with exponential backoff.
alter table public.user_notifications
  add column if not exists push_attempt_count integer not null default 0,
  add column if not exists push_next_attempt_at timestamptz;

alter table public.user_notifications
  drop constraint if exists user_notifications_push_attempt_count_check;
alter table public.user_notifications
  add constraint user_notifications_push_attempt_count_check
  check (push_attempt_count between 0 and 5);

create index if not exists user_notifications_push_retry_due_idx
  on public.user_notifications (push_next_attempt_at, created_at)
  where push_sent_at is null and push_attempt_count between 1 and 4;

comment on column public.user_notifications.push_attempt_count is
  'Total claimed server-side Push delivery attempts; capped at five.';
comment on column public.user_notifications.push_next_attempt_at is
  'Earliest time a scheduled worker may retry an incomplete Push notification.';

create or replace function public.claim_notification_push_delivery(
  p_notification_id uuid,
  p_claimed_at timestamptz,
  p_lease_expired_at timestamptz
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_attempt_count integer;
begin
  update public.user_notifications
  set push_claimed_at = p_claimed_at,
      push_attempt_count = push_attempt_count + 1
  where id = p_notification_id
    and push_sent_at is null
    and push_attempt_count < 5
    and (push_claimed_at is null or push_claimed_at < p_lease_expired_at)
    and (push_next_attempt_at is null or push_next_attempt_at <= p_claimed_at)
  returning push_attempt_count into v_attempt_count;

  return v_attempt_count;
end;
$function$;

revoke all on function public.claim_notification_push_delivery(uuid, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.claim_notification_push_delivery(uuid, timestamptz, timestamptz)
  to service_role;
