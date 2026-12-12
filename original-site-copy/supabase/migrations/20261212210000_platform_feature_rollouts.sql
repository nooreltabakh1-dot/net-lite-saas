-- Owner-controlled staged feature rollouts for merchant accounts.
-- This migration adds rollout schema and initializes the owner-selected test tenant setting.

CREATE TABLE public.platform_release_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id = true),
  test_tenant_id uuid REFERENCES public.tenants(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

INSERT INTO public.platform_release_settings (id)
VALUES (true)
ON CONFLICT (id) DO NOTHING;

-- Preselect the merchant explicitly chosen by the platform owner.
-- Keep this as configuration only; no merchant/customer records are modified.
UPDATE public.platform_release_settings
SET test_tenant_id = '2a72a75a-1205-465a-a4f1-c2cdc5011449'::uuid
WHERE id = true
  AND test_tenant_id IS NULL
  AND EXISTS (
    SELECT 1
    FROM public.tenants t
    WHERE t.id = '2a72a75a-1205-465a-a4f1-c2cdc5011449'::uuid
      AND t.status = 'active'
  );

CREATE TABLE public.platform_feature_rollouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  feature_key text NOT NULL UNIQUE
    CHECK (feature_key ~ '^[a-z][a-z0-9_]{1,62}$'),
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 2 AND 120),
  description text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'disabled'
    CHECK (status IN ('testing', 'released', 'disabled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX platform_feature_rollouts_status_idx
  ON public.platform_feature_rollouts(status);

ALTER TABLE public.platform_release_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_feature_rollouts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform owner manages release settings"
  ON public.platform_release_settings
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

CREATE POLICY "platform owner manages feature rollouts"
  ON public.platform_feature_rollouts
  FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.platform_release_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.platform_feature_rollouts TO authenticated;

-- Tenants can only ask whether a known feature is enabled for their own tenant.
-- They cannot read rollout configuration or discover the selected test tenant.
CREATE OR REPLACE FUNCTION public.is_platform_feature_enabled(p_feature_key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT
    auth.uid() IS NOT NULL
    AND NOT public.is_owner()
    AND public.current_tenant_id() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.platform_feature_rollouts r
      LEFT JOIN public.platform_release_settings s ON s.id = true
      WHERE r.feature_key = p_feature_key
        AND (
          r.status = 'released'
          OR (
            r.status = 'testing'
            AND s.test_tenant_id = public.current_tenant_id()
          )
        )
    )
$function$;

REVOKE ALL ON FUNCTION public.is_platform_feature_enabled(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_platform_feature_enabled(text) TO authenticated;

COMMENT ON TABLE public.platform_release_settings IS
  'Single platform-owner setting identifying the one merchant tenant used for staged feature testing.';
COMMENT ON TABLE public.platform_feature_rollouts IS
  'Feature rollout registry: testing enables only the selected test tenant, released enables all merchant tenants, disabled enables none.';
COMMENT ON FUNCTION public.is_platform_feature_enabled(text) IS
  'Returns feature availability for the authenticated merchant tenant without exposing rollout configuration.';
