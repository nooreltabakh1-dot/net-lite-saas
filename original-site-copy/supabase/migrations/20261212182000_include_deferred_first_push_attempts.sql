-- Include first-attempt notifications deferred only because VAPID configuration
-- was temporarily missing, while retaining a bounded 24-hour retry window in code.
drop index if exists public.user_notifications_push_retry_due_idx;
create index user_notifications_push_retry_due_idx
  on public.user_notifications (push_next_attempt_at, created_at)
  where push_sent_at is null and push_attempt_count between 0 and 4;
