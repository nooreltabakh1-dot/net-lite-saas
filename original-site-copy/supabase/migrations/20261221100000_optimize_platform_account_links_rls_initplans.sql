-- Cache the request user id once per statement in linked-account RLS policies.
-- The predicates are semantically identical; only auth.uid() evaluation changes.

ALTER POLICY "users can unlink their own linked accounts"
ON public.platform_account_links
USING (
  (SELECT auth.uid()) = user_a_id
  OR (SELECT auth.uid()) = user_b_id
);

ALTER POLICY "users can view their own linked accounts"
ON public.platform_account_links
USING (
  (SELECT auth.uid()) = user_a_id
  OR (SELECT auth.uid()) = user_b_id
);
