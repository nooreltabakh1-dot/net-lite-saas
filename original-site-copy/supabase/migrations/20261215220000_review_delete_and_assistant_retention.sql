-- Additional retention and owner-only deletion controls.
-- Existing migrations and the current subscription review triggers are untouched.
DO $policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'platform_subscription_requests'
      AND policyname = 'platform owner deletes reviewed subscription requests'
  ) THEN
    CREATE POLICY "platform owner deletes reviewed subscription requests"
      ON public.platform_subscription_requests
      FOR DELETE TO authenticated
      USING (public.is_owner() AND status IN ('approved', 'rejected'));
  END IF;
END
$policy$;

DO $cron$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purge-expired-assistant-actions') THEN
    PERFORM cron.schedule(
      'purge-expired-assistant-actions',
      '17 3 * * *',
      $job$DELETE FROM public.assistant_actions
        WHERE expires_at < now()
          AND state IN ('pending', 'confirmed', 'running', 'cancelled', 'failed', 'completed')
          AND (state <> 'running' OR expires_at < now() - interval '7 days')$job$
    );
  END IF;
END
$cron$;
