-- If a worker crashes after claiming an event, make it eligible again
-- when its five-minute lease expires. Normal completion replaces this with backoff.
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
      push_attempt_count = push_attempt_count + 1,
      push_next_attempt_at = p_claimed_at + interval '5 minutes'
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
