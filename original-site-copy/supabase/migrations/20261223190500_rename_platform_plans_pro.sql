-- Noor named the three plans Pro, Pro Plus and Pro Max. The names live on the plan
-- rows themselves, so every screen that prints a plan name (plan cards, the status
-- card, the owner's plans panel, the owner's approval screens, request summaries)
-- reads the same name without any code change.

UPDATE public.platform_plans
SET name = 'Pro', updated_at = now()
WHERE code = 'starter' AND customer_limit = 250;

UPDATE public.platform_plans
SET name = 'Pro Plus', updated_at = now()
WHERE code = 'growth' AND customer_limit = 500;

UPDATE public.platform_plans
SET name = 'Pro Max', updated_at = now()
WHERE code = 'scale' AND customer_limit = 1000;
