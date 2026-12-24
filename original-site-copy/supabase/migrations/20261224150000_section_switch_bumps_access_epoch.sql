-- Switching section has to invalidate the tenant claim in the access token.
--
-- 20261224050000_tenant_identity_claims.sql made current_tenant_id() trust the
-- app_tenant_id claim for as long as the token's app_tenant_epoch still equals
-- tenant_access_epoch. Membership changes, tenant status changes and deletion
-- jobs bump that epoch; set_current_tenant() did not. It only rewrote
-- tenant_user_context.active_tenant_id, so the token minted before the switch
-- kept naming the old section and every read after the switch resolved to the
-- section the merchant came from: the switcher appeared to work and the data
-- never moved.
--
-- Bumping the epoch here makes the old claim stale the moment the row changes,
-- so the very next statement falls back to the live derivation and reads the
-- row just written. The client refreshes its session right after this call, so
-- the next token carries the new section instead of paying the slow derivation
-- until it expires.
CREATE OR REPLACE FUNCTION public.set_current_tenant(p_tenant_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.tenant_memberships m
    JOIN public.tenants t ON t.id = m.tenant_id
    WHERE m.user_id = auth.uid()
      AND m.tenant_id = p_tenant_id
      AND m.status = 'active'
      AND t.status IN ('active', 'trial', 'suspended')
  ) THEN
    RAISE EXCEPTION 'You do not have access to this activity';
  END IF;

  INSERT INTO public.tenant_user_context(user_id, active_tenant_id, updated_at)
  VALUES (auth.uid(), p_tenant_id, now())
  ON CONFLICT (user_id) DO UPDATE
    SET active_tenant_id = EXCLUDED.active_tenant_id,
        updated_at = now();

  -- The chosen section lives in the token too; make the token that named the
  -- previous section stop being trusted.
  PERFORM public.bump_tenant_access_epoch(auth.uid());

  RETURN p_tenant_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_current_tenant(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_current_tenant(uuid) TO authenticated;
