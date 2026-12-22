-- The merchant's own name, kept beside the WhatsApp number the platform
-- contacts them on. Both come from the join request and the merchant can edit
-- them from settings; nothing else reads them.

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS contact_name text;

COMMENT ON COLUMN public.tenants.contact_name IS
  'Name the merchant entered at signup or edited in settings. Used on the settings card and as the name in platform messages.';

-- Existing tenants: take the name from their application through the
-- onboarding ledger, then fall back to the application-derived slug.
UPDATE public.tenants t
SET contact_name = a.contact_name,
    updated_at = now()
FROM public.tenant_application_onboarding o
JOIN public.tenant_applications a ON a.id = o.application_id
WHERE o.tenant_id = t.id
  AND t.contact_name IS NULL
  AND btrim(coalesce(a.contact_name, '')) <> '';

UPDATE public.tenants t
SET contact_name = a.contact_name,
    updated_at = now()
FROM public.tenant_applications a
WHERE t.contact_name IS NULL
  AND btrim(coalesce(a.contact_name, '')) <> ''
  AND t.slug IN ('application-' || a.id::text, 'we-' || a.id::text);

-- Approvals carry both the phone and the name over in one step.
CREATE OR REPLACE FUNCTION public.carry_application_phone_to_tenant()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NEW.status = 'approved' THEN
    UPDATE public.tenants
    SET contact_phone = CASE
          WHEN btrim(coalesce(NEW.phone, '')) <> '' THEN NEW.phone
          ELSE contact_phone
        END,
        contact_name = CASE
          WHEN btrim(coalesce(NEW.contact_name, '')) <> '' THEN NEW.contact_name
          ELSE contact_name
        END,
        updated_at = now()
    WHERE slug IN ('application-' || NEW.id::text, 'we-' || NEW.id::text)
      AND (
        (btrim(coalesce(NEW.phone, '')) <> '' AND contact_phone IS NULL)
        OR (btrim(coalesce(NEW.contact_name, '')) <> '' AND contact_name IS NULL)
      );
  END IF;
  RETURN NEW;
END;
$function$;
