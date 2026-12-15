-- A member may remove only the direct relationship they share with
-- the selected account. Do not rebuild/delete the whole connected component:
-- doing so allowed one group member to sever other members' relationships.
CREATE OR REPLACE FUNCTION public.unlink_linked_account(p_other_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_deleted integer := 0;
BEGIN
  IF v_actor_id IS NULL
     OR p_other_user_id IS NULL
     OR p_other_user_id = v_actor_id
  THEN
    RETURN false;
  END IF;

  DELETE FROM public.platform_account_links
  WHERE (user_a_id = v_actor_id AND user_b_id = p_other_user_id)
     OR (user_b_id = v_actor_id AND user_a_id = p_other_user_id);

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted = 1;
END;
$function$;

REVOKE ALL ON FUNCTION public.unlink_linked_account(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unlink_linked_account(uuid) TO authenticated;
