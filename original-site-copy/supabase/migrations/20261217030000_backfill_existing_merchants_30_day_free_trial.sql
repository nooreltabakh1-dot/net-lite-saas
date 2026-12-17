-- Grant the already-active free merchants the same 30-day / 100-customer
-- introductory period as merchants created after the 30-day trial rollout.
-- The backfill starts from deployment time so every existing eligible merchant
-- receives a full 30 days, regardless of when they originally registered.
-- Paid/expired subscriptions, the platform owner, and the configured test tenant
-- are deliberately excluded. No customer rows are modified or deleted.

INSERT INTO public.platform_subscriptions (
  tenant_id,
  customer_limit,
  status,
  trial_started_at,
  trial_ends_at,
  updated_at
)
SELECT
  t.id,
  100,
  'free',
  now(),
  now() + interval '30 days',
  now()
FROM public.tenants t
JOIN public.tenant_memberships tm
  ON tm.tenant_id = t.id
 AND tm.role = 'owner'
 AND tm.status = 'active'
WHERE t.status = 'active'
  AND NOT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    WHERE ur.user_id = tm.user_id
      AND ur.role = 'owner'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.platform_release_settings rs
    WHERE rs.id = true
      AND rs.test_tenant_id = t.id
  )
GROUP BY t.id
ON CONFLICT (tenant_id) DO UPDATE
SET
  customer_limit = 100,
  status = 'free',
  trial_started_at = now(),
  trial_ends_at = now() + interval '30 days',
  updated_at = now()
WHERE public.platform_subscriptions.status = 'free';
