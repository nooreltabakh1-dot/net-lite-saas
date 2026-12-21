-- The merchant support WhatsApp number is a platform setting the owner edits, and the signed-out
-- login page reads it. The page must not be able to read any other setting, so it reads through a
-- narrow function that returns that one value and nothing else, and the table itself has no anon access.

CREATE TABLE IF NOT EXISTS public.platform_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  support_whatsapp text NOT NULL DEFAULT '' CHECK (char_length(support_whatsapp) <= 32),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

INSERT INTO public.platform_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "platform owner reads platform settings" ON public.platform_settings;
CREATE POLICY "platform owner reads platform settings"
  ON public.platform_settings FOR SELECT TO authenticated
  USING (public.is_owner());

REVOKE ALL ON TABLE public.platform_settings FROM anon, authenticated;

-- The only value a signed-out page may read.
CREATE OR REPLACE FUNCTION public.public_support_whatsapp()
RETURNS text
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT coalesce((SELECT support_whatsapp FROM public.platform_settings WHERE id), '');
$function$;

REVOKE ALL ON FUNCTION public.public_support_whatsapp() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_support_whatsapp() TO anon, authenticated;

-- The owner edits it; ownership is enforced here, not only in the screen.
CREATE OR REPLACE FUNCTION public.set_platform_support_whatsapp(p_number text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_number text := coalesce(btrim(p_number), '');
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_owner() THEN
    RAISE EXCEPTION 'Platform owner permission required' USING ERRCODE = '42501';
  END IF;
  IF v_number <> '' AND v_number !~ '^\+?[0-9]{8,20}$' THEN
    RAISE EXCEPTION 'رقم الواتساب غير صحيح' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.platform_settings (id, support_whatsapp, updated_at, updated_by)
  VALUES (true, v_number, now(), auth.uid())
  ON CONFLICT (id) DO UPDATE
    SET support_whatsapp = excluded.support_whatsapp,
        updated_at = now(),
        updated_by = auth.uid();
  RETURN v_number;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_platform_support_whatsapp(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_platform_support_whatsapp(text) TO authenticated;
