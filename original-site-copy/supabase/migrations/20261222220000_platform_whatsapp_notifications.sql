-- Platform WhatsApp notifications: the platform's own sender, the owner alert
-- number, one on/off switch per notification type, editable templates, and a
-- log of every send.
--
-- Additive only: nothing here changes an existing table, policy or function
-- used by the merchant WhatsApp sending, the booking dedupe, the in-app
-- notifications or Push. The one existing table touched is `tenants`, which
-- gains a nullable `contact_phone` that nothing reads until the new code ships.

-- 1. Carry the applicant's phone into the tenant it becomes.
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS contact_phone text;

COMMENT ON COLUMN public.tenants.contact_phone IS
  'WhatsApp number supplied with the join request, carried over on approval. Used for platform notifications to the merchant.';

-- Tenants created before this column existed: take the number from the
-- application through the onboarding ledger, then fall back to the
-- application-derived slug the approval flow creates.
UPDATE public.tenants t
SET contact_phone = a.phone,
    updated_at = now()
FROM public.tenant_application_onboarding o
JOIN public.tenant_applications a ON a.id = o.application_id
WHERE o.tenant_id = t.id
  AND t.contact_phone IS NULL
  AND btrim(coalesce(a.phone, '')) <> '';

UPDATE public.tenants t
SET contact_phone = a.phone,
    updated_at = now()
FROM public.tenant_applications a
WHERE t.contact_phone IS NULL
  AND btrim(coalesce(a.phone, '')) <> ''
  AND t.slug IN ('application-' || a.id::text, 'we-' || a.id::text);

-- Future approvals: the approval flow updates tenant_applications.status to
-- 'approved', so the number follows the application without changing that
-- Edge Function.
CREATE OR REPLACE FUNCTION public.carry_application_phone_to_tenant()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NEW.status = 'approved' AND btrim(coalesce(NEW.phone, '')) <> '' THEN
    UPDATE public.tenants
    SET contact_phone = NEW.phone,
        updated_at = now()
    WHERE contact_phone IS NULL
      AND slug IN ('application-' || NEW.id::text, 'we-' || NEW.id::text);
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS tenant_applications_carry_phone ON public.tenant_applications;
CREATE TRIGGER tenant_applications_carry_phone
  AFTER UPDATE OF status ON public.tenant_applications
  FOR EACH ROW
  EXECUTE FUNCTION public.carry_application_phone_to_tenant();

-- 2. One row: the platform session, the owner alert number, the type switches.
CREATE TABLE IF NOT EXISTS public.platform_whatsapp_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  omdaa_session_id text,
  connection_status text NOT NULL DEFAULT 'not_created',
  connected_phone text,
  connected_name text,
  owner_alert_phone text,
  enabled_types jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

ALTER TABLE public.platform_whatsapp_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.platform_whatsapp_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.platform_whatsapp_settings TO service_role;

-- 3. Editable templates. A missing row means the built-in default is used.
CREATE TABLE IF NOT EXISTS public.platform_whatsapp_templates (
  template_key text PRIMARY KEY,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

ALTER TABLE public.platform_whatsapp_templates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.platform_whatsapp_templates FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.platform_whatsapp_templates TO service_role;

-- 4. Every send attempt, so a failure is visible instead of silent.
CREATE TABLE IF NOT EXISTS public.platform_whatsapp_sends (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  template_key text NOT NULL,
  audience text NOT NULL CHECK (audience IN ('merchant', 'owner')),
  tenant_id uuid REFERENCES public.tenants(id) ON DELETE SET NULL,
  recipient_phone text,
  status text NOT NULL CHECK (status IN ('sent', 'failed', 'skipped')),
  error text,
  provider_ref text
);

CREATE INDEX IF NOT EXISTS platform_whatsapp_sends_created_at_idx
  ON public.platform_whatsapp_sends (created_at DESC);
CREATE INDEX IF NOT EXISTS platform_whatsapp_sends_tenant_idx
  ON public.platform_whatsapp_sends (tenant_id, created_at DESC);

ALTER TABLE public.platform_whatsapp_sends ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.platform_whatsapp_sends FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.platform_whatsapp_sends TO service_role;
