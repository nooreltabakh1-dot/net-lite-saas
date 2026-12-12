-- NET LITE has exactly one platform owner account.
-- A partial unique index prevents a second owner even for privileged inserts.
CREATE UNIQUE INDEX IF NOT EXISTS user_roles_single_platform_owner_uidx
  ON public.user_roles (role)
  WHERE role = 'owner';

-- Keep the owner assignment immutable. Deleting the auth.users row also cascades
-- into user_roles, so this trigger intentionally blocks accidental owner deletion.
CREATE OR REPLACE FUNCTION public.prevent_platform_owner_role_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF OLD.role = 'owner' THEN
    RAISE EXCEPTION 'The single platform owner assignment is protected from update or deletion.'
      USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.prevent_platform_owner_role_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS protect_single_platform_owner_role ON public.user_roles;
CREATE TRIGGER protect_single_platform_owner_role
  BEFORE UPDATE OR DELETE ON public.user_roles
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_platform_owner_role_mutation();
