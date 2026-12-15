-- Keep platform audit events at minute precision; operational timestamps elsewhere remain untouched.
ALTER TABLE public.platform_audit_log
  ALTER COLUMN created_at SET DEFAULT date_trunc('minute', now());
