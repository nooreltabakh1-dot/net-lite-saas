-- Track Push completion and an expiring delivery lease separately from the JSON payload.
-- This keeps legacy pushSentAt payload markers readable while making new claims atomic.
ALTER TABLE public.user_notifications
  ADD COLUMN IF NOT EXISTS push_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS push_claimed_at timestamptz;

COMMENT ON COLUMN public.user_notifications.push_sent_at IS
  'Server-side timestamp indicating at least one Push endpoint accepted delivery.';
COMMENT ON COLUMN public.user_notifications.push_claimed_at IS
  'Short-lived server-side lease preventing concurrent Push attempts for one notification.';
