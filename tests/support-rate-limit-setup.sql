CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $roles$
BEGIN
  CREATE ROLE anon NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL;
END;
$roles$;
DO $roles$
BEGIN
  CREATE ROLE authenticated NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL;
END;
$roles$;
DO $roles$
BEGIN
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
EXCEPTION WHEN duplicate_object THEN NULL;
END;
$roles$;

CREATE SCHEMA IF NOT EXISTS private;
CREATE TABLE private.tenant_application_rate_limits (
  ip_fingerprint text PRIMARY KEY CHECK (ip_fingerprint ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  updated_at timestamptz NOT NULL
);
CREATE TABLE public.account_access_support_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_name text NOT NULL,
  contact_email text NOT NULL,
  account_status text NOT NULL,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The production migration replaces the existing RPC; provide its pre-migration
-- signature and public grants so this isolated test exercises the upgrade path.
CREATE OR REPLACE FUNCTION public.submit_account_access_support(
  p_name text,
  p_email text,
  p_message text,
  p_account_status text
)
RETURNS uuid
LANGUAGE sql
SECURITY DEFINER
AS $function$
  SELECT gen_random_uuid();
$function$;
GRANT EXECUTE ON FUNCTION public.submit_account_access_support(text, text, text, text)
  TO PUBLIC, anon, authenticated;
