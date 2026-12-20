CREATE OR REPLACE FUNCTION public.family_group_directory(p_tenant_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE result jsonb;
BEGIN
  IF p_tenant_id IS DISTINCT FROM public.current_tenant_id() THEN
    RAISE EXCEPTION 'Tenant scope mismatch' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'group_number', g.group_number,
           'name', g.name,
           'kind', g.kind,
           'active_lines', coalesce(u.active_lines, 0),
           'allocated_gb', coalesce(u.allocated_gb, 0)
         ) ORDER BY g.group_number), '[]'::jsonb)
  INTO result
  FROM public.family_groups g
  LEFT JOIN (
    SELECT s.family_number,
           count(*) AS active_lines,
           sum(greatest(0, coalesce(s.size_gb, 0))) AS allocated_gb
    FROM public.subscriptions s
    JOIN public.customers c ON c.tenant_id = s.tenant_id AND c.id = s.customer_id
    WHERE s.tenant_id = p_tenant_id
      AND coalesce(s.family_number, '') <> ''
      AND s.status = 'active'
      AND c.status = 'active'
      AND s.package_type <> 'air'
    GROUP BY s.family_number
  ) u ON u.family_number = g.group_number
  WHERE g.tenant_id = p_tenant_id;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.family_group_directory(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.family_group_directory(uuid) TO authenticated;
