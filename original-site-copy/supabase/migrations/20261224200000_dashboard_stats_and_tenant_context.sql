-- Two database wins from the measurement:
--
--   * dashboard_stats is the app's most expensive query: 1,855 calls a day at
--     67.6 ms mean. It read the same rows eight times over. It now reads them
--     three times, and a per-section cache answers a page refresh for a few
--     seconds. The cache is stamped by the tables the numbers come from, so a
--     change the merchant makes shows on their very next view.
--
--   * current_user_tenant_context resolved the tenant five times per call
--     (once itself, once inside each helper it called) and asked has_role
--     twice for each of those. It now resolves everything in one pass, and the
--     app stops asking for the tenant id separately, because the context call
--     already carries it.
--
-- No new indexes: at 112 rows the planner ignores them and they only slow
-- writes.

-- ---------------------------------------------------------------------------
-- The numbers themselves: one pass per source table
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.dashboard_stats_compute()
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
WITH t AS (
  SELECT
    d,
    make_timestamptz(
      extract(year FROM d)::integer,
      extract(month FROM d)::integer,
      1, 0, 0, 0,
      'Africa/Cairo'
    ) AS month_start,
    make_timestamptz(
      extract(year FROM (d + interval '1 month'))::integer,
      extract(month FROM (d + interval '1 month'))::integer,
      1, 0, 0, 0,
      'Africa/Cairo'
    ) AS next_month_start
  FROM (SELECT public.cairo_today() AS d) today
),
customers_one_pass AS (
  SELECT
    count(*) FILTER (WHERE status = 'active') AS active_customers,
    count(*) FILTER (WHERE status = 'reserved') AS reserved_customers,
    count(*) FILTER (WHERE status = 'archived') AS archived_customers
  FROM public.customers
),
open_inv AS (
  SELECT
    count(*) AS unpaid_invoices,
    count(*) FILTER (WHERE now() > i.payment_deadline_at) AS overdue_invoices,
    count(DISTINCT i.customer_id) AS debtors,
    coalesce(sum(i.amount), 0) AS pending_amount
  FROM public.invoices i
  JOIN public.customers c ON c.id = i.customer_id
  WHERE i.status = 'pending'
    AND c.status <> 'archived'
),
lines AS (
  SELECT count(*) AS active_lines
  FROM public.subscriptions s
  JOIN public.customers c ON c.id = s.customer_id
  WHERE s.status = 'active'
    AND c.status <> 'archived'
),
paid_month AS (
  SELECT
    coalesce(sum(i.amount), 0) AS paid_amount_month,
    count(*) AS paid_count_month
  FROM public.invoices i
  CROSS JOIN t
  WHERE i.status = 'paid'
    AND i.paid_at >= t.month_start
    AND i.paid_at < t.next_month_start
)
SELECT jsonb_build_object(
  'active_customers', cu.active_customers,
  'reserved_customers', cu.reserved_customers,
  'archived_customers', cu.archived_customers,
  'active_lines', ln.active_lines,
  'unpaid_invoices', oi.unpaid_invoices,
  'overdue_invoices', oi.overdue_invoices,
  'debtors', oi.debtors,
  'pending_amount', oi.pending_amount,
  'paid_amount_month', pm.paid_amount_month,
  'paid_count_month', pm.paid_count_month,
  'today', t.d
)
FROM customers_one_pass cu, open_inv oi, lines ln, paid_month pm, t;
$function$;

-- ---------------------------------------------------------------------------
-- The cache: stamped by the tables the numbers are read from
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.dashboard_stats_stamp (
  tenant_id uuid PRIMARY KEY,
  stamp bigint NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.dashboard_stats_cache (
  tenant_id uuid PRIMARY KEY,
  payload jsonb NOT NULL,
  stamp bigint NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.dashboard_stats_stamp ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dashboard_stats_cache ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS dashboard_stats_stamp_read ON public.dashboard_stats_stamp;
CREATE POLICY dashboard_stats_stamp_read ON public.dashboard_stats_stamp
  FOR SELECT TO authenticated
  USING (tenant_id = public.current_tenant_id());

DROP POLICY IF EXISTS dashboard_stats_cache_read ON public.dashboard_stats_cache;
CREATE POLICY dashboard_stats_cache_read ON public.dashboard_stats_cache
  FOR SELECT TO authenticated
  USING (tenant_id = public.current_tenant_id());

REVOKE ALL ON public.dashboard_stats_stamp FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.dashboard_stats_cache FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.dashboard_stats_stamp TO authenticated;
GRANT SELECT ON public.dashboard_stats_cache TO authenticated;

-- A statement that touches a section's rows bumps that section once, however
-- many rows it moved: a bulk import must not cost one write per customer.
CREATE OR REPLACE FUNCTION public.dashboard_stats_bump_new()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_tenant uuid;
BEGIN
  FOR v_tenant IN SELECT DISTINCT tenant_id FROM new_rows WHERE tenant_id IS NOT NULL LOOP
    INSERT INTO public.dashboard_stats_stamp (tenant_id, stamp, updated_at)
    VALUES (v_tenant, 1, now())
    ON CONFLICT (tenant_id) DO UPDATE
      SET stamp = public.dashboard_stats_stamp.stamp + 1,
          updated_at = now();
  END LOOP;
  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.dashboard_stats_bump_old()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_tenant uuid;
BEGIN
  FOR v_tenant IN SELECT DISTINCT tenant_id FROM old_rows WHERE tenant_id IS NOT NULL LOOP
    INSERT INTO public.dashboard_stats_stamp (tenant_id, stamp, updated_at)
    VALUES (v_tenant, 1, now())
    ON CONFLICT (tenant_id) DO UPDATE
      SET stamp = public.dashboard_stats_stamp.stamp + 1,
          updated_at = now();
  END LOOP;
  RETURN NULL;
END;
$function$;

DROP TRIGGER IF EXISTS dashboard_stats_bump_customers_ins ON public.customers;
CREATE TRIGGER dashboard_stats_bump_customers_ins
  AFTER INSERT ON public.customers
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.dashboard_stats_bump_new();

DROP TRIGGER IF EXISTS dashboard_stats_bump_customers_upd ON public.customers;
CREATE TRIGGER dashboard_stats_bump_customers_upd
  AFTER UPDATE ON public.customers
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.dashboard_stats_bump_new();

DROP TRIGGER IF EXISTS dashboard_stats_bump_customers_del ON public.customers;
CREATE TRIGGER dashboard_stats_bump_customers_del
  AFTER DELETE ON public.customers
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.dashboard_stats_bump_old();

DROP TRIGGER IF EXISTS dashboard_stats_bump_invoices_ins ON public.invoices;
CREATE TRIGGER dashboard_stats_bump_invoices_ins
  AFTER INSERT ON public.invoices
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.dashboard_stats_bump_new();

DROP TRIGGER IF EXISTS dashboard_stats_bump_invoices_upd ON public.invoices;
CREATE TRIGGER dashboard_stats_bump_invoices_upd
  AFTER UPDATE ON public.invoices
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.dashboard_stats_bump_new();

DROP TRIGGER IF EXISTS dashboard_stats_bump_invoices_del ON public.invoices;
CREATE TRIGGER dashboard_stats_bump_invoices_del
  AFTER DELETE ON public.invoices
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.dashboard_stats_bump_old();

DROP TRIGGER IF EXISTS dashboard_stats_bump_subscriptions_ins ON public.subscriptions;
CREATE TRIGGER dashboard_stats_bump_subscriptions_ins
  AFTER INSERT ON public.subscriptions
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.dashboard_stats_bump_new();

DROP TRIGGER IF EXISTS dashboard_stats_bump_subscriptions_upd ON public.subscriptions;
CREATE TRIGGER dashboard_stats_bump_subscriptions_upd
  AFTER UPDATE ON public.subscriptions
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.dashboard_stats_bump_new();

DROP TRIGGER IF EXISTS dashboard_stats_bump_subscriptions_del ON public.subscriptions;
CREATE TRIGGER dashboard_stats_bump_subscriptions_del
  AFTER DELETE ON public.subscriptions
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.dashboard_stats_bump_old();

-- Written only for the caller's own section, so no one can poison another
-- merchant's cache: the section is resolved here, never taken from the caller.
CREATE OR REPLACE FUNCTION public.dashboard_stats_cache_put(p_payload jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_tenant uuid := public.current_tenant_id();
  v_stamp bigint;
BEGIN
  IF v_tenant IS NULL OR p_payload IS NULL THEN RETURN; END IF;
  SELECT stamp INTO v_stamp FROM public.dashboard_stats_stamp WHERE tenant_id = v_tenant;
  INSERT INTO public.dashboard_stats_cache (tenant_id, payload, stamp, computed_at)
  VALUES (v_tenant, p_payload, COALESCE(v_stamp, 0), now())
  ON CONFLICT (tenant_id) DO UPDATE
    SET payload = EXCLUDED.payload,
        stamp = EXCLUDED.stamp,
        computed_at = EXCLUDED.computed_at;
END;
$function$;
REVOKE ALL ON FUNCTION public.dashboard_stats_cache_put(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dashboard_stats_cache_put(jsonb) TO authenticated;

-- The cached payload, or NULL when it has to be recomputed: five seconds, and
-- never across a write to the section.
CREATE OR REPLACE FUNCTION public.dashboard_stats_cached()
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  SELECT c.payload
  FROM public.dashboard_stats_cache c
  WHERE c.tenant_id = public.current_tenant_id()
    AND now() - c.computed_at < interval '5 seconds'
    AND c.stamp = COALESCE(
      (SELECT s.stamp FROM public.dashboard_stats_stamp s WHERE s.tenant_id = c.tenant_id),
      0
    )
  LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public.dashboard_stats_cached() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dashboard_stats_cached() TO authenticated;

-- Same name the app already calls: cached when it can be, computed when it
-- cannot, and never failing because the cache is unavailable.
CREATE OR REPLACE FUNCTION public.dashboard_stats()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_cached jsonb;
  v_payload jsonb;
BEGIN
  v_cached := public.dashboard_stats_cached();
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;
  v_payload := public.dashboard_stats_compute();
  BEGIN
    PERFORM public.dashboard_stats_cache_put(v_payload);
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN v_payload;
END;
$function$;

-- ---------------------------------------------------------------------------
-- current_tenant_id: one evaluation of the role and the deletion guard
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_tenant_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  WITH guard AS (
    SELECT
      auth.uid() AS uid,
      public.has_role(auth.uid(), 'owner') AS is_owner,
      EXISTS (
        SELECT 1
        FROM public.tenant_account_deletion_jobs j
        WHERE j.user_id = auth.uid()
          AND j.status <> 'completed'
      ) AS deleting
  )
  SELECT COALESCE(
    (
      SELECT c.active_tenant_id
      FROM public.tenant_user_context c
      JOIN public.tenant_memberships m
        ON m.user_id = c.user_id
       AND m.tenant_id = c.active_tenant_id
       AND m.status = 'active'
      JOIN public.tenants selected_tenant
        ON selected_tenant.id = c.active_tenant_id
       AND selected_tenant.status IN ('active', 'trial', 'suspended')
      CROSS JOIN guard g
      WHERE c.user_id = g.uid
        AND NOT g.is_owner
        AND NOT g.deleting
      LIMIT 1
    ),
    (
      SELECT m.tenant_id
      FROM public.tenant_memberships m
      JOIN public.tenants t ON t.id = m.tenant_id
      CROSS JOIN guard g
      WHERE m.user_id = g.uid
        AND m.status = 'active'
        AND t.status IN ('active', 'trial', 'suspended')
        AND NOT g.is_owner
        AND NOT g.deleting
      ORDER BY
        CASE WHEN t.status IN ('active', 'trial') THEN 0 ELSE 1 END,
        m.created_at,
        m.tenant_id
      LIMIT 1
    )
  )
$$;

-- ---------------------------------------------------------------------------
-- current_user_tenant_context: one pass, not five
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_user_tenant_context()
RETURNS TABLE(
  current_tenant_id uuid,
  current_user_tenant_status text,
  current_user_tenant_suspension_reason text,
  current_user_tenant_deletion_status text,
  is_tenant_admin boolean,
  tenant_slug text
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_tenant_id uuid;
  v_slug text;
  v_status text;
  v_reason text;
  v_role text;
  v_is_owner boolean;
  v_deletion text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  v_tenant_id := public.current_tenant_id();

  v_deletion := (
    SELECT CASE
      WHEN j.status = 'auth_pending'
        AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = j.user_id)
        THEN 'completed'
      ELSE j.status
    END
    FROM public.tenant_account_deletion_jobs j
    WHERE j.user_id = v_uid
    ORDER BY j.created_at DESC
    LIMIT 1
  );

  IF v_tenant_id IS NULL THEN
    RETURN QUERY SELECT NULL::uuid, NULL::text, NULL::text, v_deletion, false, NULL::text;
    RETURN;
  END IF;

  -- One row carries everything the four helpers used to look up separately.
  SELECT t.slug, t.status, t.suspension_reason, tm.role
    INTO v_slug, v_status, v_reason, v_role
  FROM public.tenants t
  JOIN public.tenant_memberships tm
    ON tm.tenant_id = t.id
   AND tm.user_id = v_uid
   AND tm.status = 'active'
  WHERE t.id = v_tenant_id
  LIMIT 1;

  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Tenant scope mismatch' USING ERRCODE = '42501';
  END IF;
  IF v_slug IS NULL THEN
    RAISE EXCEPTION 'Tenant context unavailable' USING ERRCODE = '42501';
  END IF;

  v_is_owner := public.has_role(v_uid, 'owner');

  RETURN QUERY SELECT
    v_tenant_id,
    v_status,
    CASE WHEN v_status = 'suspended' AND NOT v_is_owner THEN v_reason ELSE NULL::text END,
    v_deletion,
    (NOT v_is_owner AND v_role IN ('owner', 'admin') AND v_status IN ('active', 'trial')),
    v_slug;
END;
$function$;

REVOKE ALL ON FUNCTION public.current_user_tenant_context() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_tenant_context() TO authenticated;
