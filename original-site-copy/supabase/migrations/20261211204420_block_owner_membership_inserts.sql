-- The platform owner has exactly one protected legacy tenant mapping.
-- Prevent a second membership from being inserted for the owner account;
-- otherwise platform_owner_tenant_id() could resolve an arbitrary tenant.
CREATE OR REPLACE FUNCTION public.prevent_platform_owner_membership_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_owner_user_id uuid;
BEGIN
  SELECT ur.user_id
    INTO v_owner_user_id
  FROM public.user_roles ur
  WHERE ur.role = 'owner'
  LIMIT 1;

  IF (TG_OP = 'INSERT' AND NEW.user_id = v_owner_user_id)
     OR (TG_OP = 'DELETE' AND OLD.user_id = v_owner_user_id)
     OR (TG_OP = 'UPDATE' AND (
       OLD.user_id = v_owner_user_id
       OR NEW.user_id = v_owner_user_id
     )) THEN
    RAISE EXCEPTION 'The platform owner tenant membership is protected from insertion, update, or deletion.'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS protect_platform_owner_membership
  ON public.tenant_memberships;

CREATE TRIGGER protect_platform_owner_membership
  BEFORE INSERT OR UPDATE OR DELETE ON public.tenant_memberships
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_platform_owner_membership_mutation();
