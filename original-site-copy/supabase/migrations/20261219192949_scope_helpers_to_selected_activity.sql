-- Multi-section compatibility: every authenticated merchant helper must resolve
-- the explicitly selected activity, never an arbitrary membership row.

CREATE OR REPLACE FUNCTION public.is_tenant_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, auth
AS $function$
  SELECT NOT public.has_role(auth.uid(), 'owner')
    AND EXISTS (
      SELECT 1
      FROM public.tenant_memberships tm
      JOIN public.tenants t ON t.id = tm.tenant_id
      WHERE tm.user_id = auth.uid()
        AND tm.tenant_id = public.current_tenant_id()
        AND tm.status = 'active'
        AND tm.role IN ('owner', 'admin')
        AND t.status IN ('active', 'trial')
    )
$function$;
REVOKE ALL ON FUNCTION public.is_tenant_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_tenant_admin() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.current_user_tenant_status()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT t.status
  FROM public.tenants t
  JOIN public.tenant_memberships tm
    ON tm.tenant_id = t.id
   AND tm.user_id = auth.uid()
   AND tm.status = 'active'
  WHERE t.id = public.current_tenant_id()
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.current_user_tenant_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_tenant_status() TO authenticated;

CREATE OR REPLACE FUNCTION public.current_user_tenant_suspension_reason()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
  SELECT t.suspension_reason
  FROM public.tenants t
  JOIN public.tenant_memberships tm
    ON tm.tenant_id = t.id
   AND tm.user_id = auth.uid()
   AND tm.status = 'active'
  WHERE t.id = public.current_tenant_id()
    AND t.status = 'suspended'
    AND NOT public.has_role(auth.uid(), 'owner')
  LIMIT 1
$function$;
REVOKE ALL ON FUNCTION public.current_user_tenant_suspension_reason() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_tenant_suspension_reason() TO authenticated;

-- Linked-account entitlement is account-wide: any eligible section grants the
-- existing account-link feature, while subscriptions themselves remain per tenant.
CREATE OR REPLACE FUNCTION public.user_can_use_linked_accounts(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
BEGIN
  IF p_user_id IS NULL THEN RETURN false; END IF;

  IF EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = p_user_id AND ur.role = 'owner'
  ) THEN RETURN true; END IF;

  IF public.platform_free_mode_enabled() THEN RETURN true; END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.tenant_memberships tm
    JOIN public.tenants t ON t.id = tm.tenant_id
    WHERE tm.user_id = p_user_id
      AND tm.status = 'active'
      AND tm.role IN ('owner', 'admin')
      AND t.status IN ('active', 'trial')
      AND (
        EXISTS (
          SELECT 1 FROM public.platform_release_settings prs
          WHERE prs.id = true AND prs.test_tenant_id = tm.tenant_id
        )
        OR EXISTS (
          SELECT 1 FROM public.platform_subscriptions ps
          WHERE ps.tenant_id = tm.tenant_id
            AND (
              (ps.status = 'active' AND ps.ends_at IS NOT NULL AND ps.ends_at > now())
              OR (ps.status = 'free' AND ps.trial_ends_at IS NOT NULL AND ps.trial_ends_at > now())
            )
        )
      )
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.user_can_use_linked_accounts(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.user_can_use_linked_accounts(uuid) TO service_role;

-- A support report is always filed against the section currently selected by
-- the merchant, including when that section is suspended.
CREATE OR REPLACE FUNCTION public.submit_suspended_merchant_issue_report(
  p_description text,
  p_location text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_tenant_id uuid := public.current_tenant_id();
  v_description text := btrim(coalesce(p_description, ''));
  v_location text := btrim(coalesce(p_location, ''));
  v_report_id uuid;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول لإرسال البلاغ.'; END IF;
  IF char_length(v_description) < 5 OR char_length(v_description) > 5000 THEN
    RAISE EXCEPTION 'اكتب وصفًا من 5 إلى 5000 حرف.';
  END IF;
  IF char_length(v_location) < 2 OR char_length(v_location) > 500 THEN
    RAISE EXCEPTION 'حدد مكان المشكلة بشكل صحيح.';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.tenant_memberships tm
    JOIN public.tenants t ON t.id = tm.tenant_id
    WHERE tm.user_id = v_user_id
      AND tm.tenant_id = v_tenant_id
      AND tm.status = 'active'
      AND tm.role IN ('owner', 'admin')
      AND t.status = 'suspended'
      AND NOT public.has_role(v_user_id, 'owner')
      AND NOT EXISTS (
        SELECT 1 FROM public.tenant_account_deletion_jobs j
        WHERE j.user_id = v_user_id AND j.status <> 'completed'
      )
  ) THEN RAISE EXCEPTION 'لا يمكن إرسال بلاغ من هذا الحساب.'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_user_id::text, 0));
  IF (
    SELECT count(*) FROM public.merchant_issue_reports r
    WHERE r.submitted_by = v_user_id
      AND r.created_at > now() - interval '1 hour'
  ) >= 3 THEN
    RAISE EXCEPTION 'تم إرسال عدة بلاغات مؤخرًا. حاول مرة أخرى بعد قليل.';
  END IF;

  INSERT INTO public.merchant_issue_reports(tenant_id, submitted_by, issue_description, issue_location)
  VALUES(v_tenant_id, v_user_id, v_description, v_location)
  RETURNING id INTO v_report_id;
  RETURN v_report_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.submit_suspended_merchant_issue_report(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_suspended_merchant_issue_report(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_merchant_issue_report(
  p_description text,
  p_location text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_tenant_id uuid := public.current_tenant_id();
  v_description text := btrim(coalesce(p_description, ''));
  v_location text := btrim(coalesce(p_location, ''));
  v_report_id uuid;
BEGIN
  IF v_user_id IS NULL OR public.has_role(v_user_id, 'owner') THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول بحساب تاجر لإرسال البلاغ.';
  END IF;
  IF char_length(v_description) < 5 OR char_length(v_description) > 5000 THEN
    RAISE EXCEPTION 'اكتب وصفًا من 5 إلى 5000 حرف.';
  END IF;
  IF char_length(v_location) < 2 OR char_length(v_location) > 500 THEN
    RAISE EXCEPTION 'حدد مكان المشكلة بشكل صحيح.';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.tenant_memberships tm
    JOIN public.tenants t ON t.id = tm.tenant_id
    WHERE tm.user_id = v_user_id
      AND tm.tenant_id = v_tenant_id
      AND tm.status = 'active'
      AND tm.role IN ('owner', 'admin')
      AND t.status IN ('active', 'suspended')
      AND NOT EXISTS (
        SELECT 1 FROM public.tenant_account_deletion_jobs j
        WHERE j.user_id = v_user_id AND j.status <> 'completed'
      )
  ) THEN RAISE EXCEPTION 'لا يمكن إرسال بلاغ من هذا الحساب.'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_tenant_id::text, 0));
  IF EXISTS (
    SELECT 1
    FROM public.merchant_issue_reports r
    WHERE r.tenant_id = v_tenant_id
      AND (r.created_at AT TIME ZONE 'Africa/Cairo')::date =
          (now() AT TIME ZONE 'Africa/Cairo')::date
  ) THEN
    RAISE EXCEPTION 'تم إرسال بلاغ اليوم بالفعل. يمكنك إرسال بلاغ جديد بعد الساعة 12:00 صباحًا.';
  END IF;

  INSERT INTO public.merchant_issue_reports(tenant_id, submitted_by, issue_description, issue_location)
  VALUES(v_tenant_id, v_user_id, v_description, v_location)
  RETURNING id INTO v_report_id;
  RETURN v_report_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.submit_merchant_issue_report(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_merchant_issue_report(text, text) TO authenticated;


-- Keep linked-account cards aligned with the target account's last selected section.
-- The existing recursive link graph and platform-owner MFA/TOTP gate are preserved.
CREATE OR REPLACE FUNCTION public.list_linked_accounts()
RETURNS TABLE(
  user_id uuid,
  email text,
  display_name text,
  account_type text,
  business_name text,
  can_switch boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
  WITH RECURSIVE linked_users(user_id) AS (
    SELECT CASE WHEN l.user_a_id = auth.uid() THEN l.user_b_id ELSE l.user_a_id END
    FROM public.platform_account_links l
    WHERE auth.uid() IS NOT NULL
      AND (l.user_a_id = auth.uid() OR l.user_b_id = auth.uid())
    UNION
    SELECT CASE WHEN l.user_a_id = linked.user_id THEN l.user_b_id ELSE l.user_a_id END
    FROM public.platform_account_links l
    JOIN linked_users linked ON l.user_a_id = linked.user_id OR l.user_b_id = linked.user_id
  )
  SELECT
    linked.user_id,
    u.email::text,
    coalesce(
      nullif(u.raw_user_meta_data ->> 'full_name', ''),
      nullif(u.raw_user_meta_data ->> 'name', ''),
      u.email
    )::text AS display_name,
    CASE WHEN EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = u.id AND ur.role = 'owner'
    ) THEN 'platform_owner' ELSE 'merchant' END::text AS account_type,
    (
      SELECT ts.business_name
      FROM public.tenant_memberships tm
      JOIN public.tenant_settings ts ON ts.tenant_id = tm.tenant_id
      WHERE tm.user_id = u.id AND tm.status = 'active'
      ORDER BY
        (tm.tenant_id = (
          SELECT context.active_tenant_id
          FROM public.tenant_user_context context
          WHERE context.user_id = u.id
        )) DESC,
        tm.created_at ASC
      LIMIT 1
    )::text AS business_name,
    public.user_can_use_linked_accounts(u.id) AS can_switch
  FROM linked_users linked
  JOIN auth.users u ON u.id = linked.user_id
  WHERE linked.user_id <> auth.uid()
    AND (
      NOT EXISTS (
        SELECT 1 FROM public.user_roles caller_role
        WHERE caller_role.user_id = auth.uid() AND caller_role.role = 'owner'
      )
      OR (
        (auth.jwt() ->> 'aal') = 'aal2'
        AND EXISTS (
          SELECT 1
          FROM jsonb_array_elements(COALESCE(auth.jwt() -> 'amr', '[]'::jsonb)) AS auth_methods(method_claim)
          WHERE method_claim ->> 'method' = 'totp'
        )
        AND EXISTS (
          SELECT 1 FROM auth.mfa_factors factor
          WHERE factor.user_id = auth.uid()
            AND factor.factor_type = 'totp'
            AND factor.status = 'verified'
        )
      )
    )
  ORDER BY display_name, u.email;
$function$;
REVOKE ALL ON FUNCTION public.list_linked_accounts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_linked_accounts() TO authenticated;
