-- Persist the launch-intro brand explicitly: application-created tenants do not
-- necessarily have a slug prefix that identifies their brand.
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS brand text NOT NULL DEFAULT 'etisalat';

DO $$
BEGIN
  ALTER TABLE public.tenants
    DROP CONSTRAINT IF EXISTS tenants_brand_check;

  ALTER TABLE public.tenants
    ADD CONSTRAINT tenants_brand_check
    CHECK (brand IN ('etisalat', 'we'));
END
$$;

UPDATE public.tenants
SET brand = 'we'
WHERE lower(btrim(coalesce(name, ''))) = 'we'
   OR coalesce(slug, '') LIKE 'we-%';
