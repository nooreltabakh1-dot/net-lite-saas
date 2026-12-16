-- Allow the current account to remove any member of its linked group,
-- including members connected through other accounts. The selected member is
-- removed while all remaining members stay connected as one group.
CREATE OR REPLACE FUNCTION public.unlink_linked_account(p_other_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_group_members uuid[];
  v_deleted integer := 0;
BEGIN
  IF v_actor_id IS NULL
     OR p_other_user_id IS NULL
     OR p_other_user_id = v_actor_id
  THEN
    RETURN false;
  END IF;

  -- Serialize group-unlink operations to avoid overlapping graph rebuilds.
  PERFORM pg_advisory_xact_lock(hashtextextended('platform_account_links_unlink', 0));

  WITH RECURSIVE linked_users(user_id) AS (
    SELECT CASE
      WHEN l.user_a_id = v_actor_id THEN l.user_b_id
      ELSE l.user_a_id
    END
    FROM public.platform_account_links l
    WHERE l.user_a_id = v_actor_id OR l.user_b_id = v_actor_id

    UNION

    SELECT CASE
      WHEN l.user_a_id = linked.user_id THEN l.user_b_id
      ELSE l.user_a_id
    END
    FROM public.platform_account_links l
    JOIN linked_users linked
      ON l.user_a_id = linked.user_id OR l.user_b_id = linked.user_id
  )
  SELECT array_agg(DISTINCT user_id)
    INTO v_group_members
  FROM (
    SELECT v_actor_id AS user_id
    UNION ALL
    SELECT user_id FROM linked_users
  ) members;

  IF v_group_members IS NULL
     OR NOT (p_other_user_id = ANY(v_group_members))
  THEN
    RETURN false;
  END IF;

  -- Lock existing edges in this group before rebuilding its remaining members.
  PERFORM 1
  FROM public.platform_account_links l
  WHERE l.user_a_id = ANY(v_group_members)
    AND l.user_b_id = ANY(v_group_members)
  FOR UPDATE;

  DELETE FROM public.platform_account_links
  WHERE user_a_id = ANY(v_group_members)
    AND user_b_id = ANY(v_group_members);

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  IF v_deleted = 0 THEN
    RETURN false;
  END IF;

  -- Reconnect everyone except the selected account. A chain is sufficient
  -- to keep the remaining group fully connected without merging tenant data.
  WITH remaining_members AS (
    SELECT DISTINCT member_id AS user_id
    FROM unnest(v_group_members) AS member_id
    WHERE member_id <> p_other_user_id
  ),
  ordered_members AS (
    SELECT
      user_id,
      lead(user_id) OVER (ORDER BY user_id) AS next_user_id
    FROM remaining_members
  )
  INSERT INTO public.platform_account_links (user_a_id, user_b_id, created_by)
  SELECT
    LEAST(user_id, next_user_id),
    GREATEST(user_id, next_user_id),
    v_actor_id
  FROM ordered_members
  WHERE next_user_id IS NOT NULL
  ON CONFLICT (user_a_id, user_b_id) DO NOTHING;

  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.unlink_linked_account(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unlink_linked_account(uuid) TO authenticated;
