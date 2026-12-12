-- Optimize authenticated RLS policies by evaluating request identity/context once
-- per statement instead of once per candidate row. Predicate semantics are unchanged.

ALTER POLICY "tenant owners read assistant actions"
ON public.assistant_actions
USING (
  tenant_id = (SELECT public.current_tenant_id())
  AND owner_id = (SELECT auth.uid())
);

ALTER POLICY "tenant owners read assistant recipients"
ON public.assistant_recipients
USING (
  tenant_id = (SELECT public.current_tenant_id())
  AND EXISTS (
    SELECT 1
    FROM public.assistant_actions AS a
    WHERE a.id = assistant_recipients.action_id
      AND a.tenant_id = (SELECT public.current_tenant_id())
      AND a.owner_id = (SELECT auth.uid())
  )
);

ALTER POLICY "tenant owners manage assistant settings"
ON public.assistant_settings
USING (
  tenant_id = (SELECT public.current_tenant_id())
  AND owner_id = (SELECT auth.uid())
)
WITH CHECK (
  tenant_id = (SELECT public.current_tenant_id())
  AND owner_id = (SELECT auth.uid())
);

ALTER POLICY "notification_preferences_delete_own"
ON public.notification_preferences
USING (
  user_id = (SELECT auth.uid())
  AND (
    (tenant_id IS NULL AND (SELECT public.is_owner()))
    OR tenant_id = (SELECT public.current_tenant_id())
  )
);

ALTER POLICY "notification_preferences_insert_own"
ON public.notification_preferences
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND (
    (tenant_id IS NULL AND (SELECT public.is_owner()))
    OR tenant_id = (SELECT public.current_tenant_id())
  )
);

ALTER POLICY "notification_preferences_select_own"
ON public.notification_preferences
USING (
  user_id = (SELECT auth.uid())
  AND (
    (tenant_id IS NULL AND (SELECT public.is_owner()))
    OR tenant_id = (SELECT public.current_tenant_id())
  )
);

ALTER POLICY "notification_preferences_update_own"
ON public.notification_preferences
USING (
  user_id = (SELECT auth.uid())
  AND (
    (tenant_id IS NULL AND (SELECT public.is_owner()))
    OR tenant_id = (SELECT public.current_tenant_id())
  )
)
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND (
    (tenant_id IS NULL AND (SELECT public.is_owner()))
    OR tenant_id = (SELECT public.current_tenant_id())
  )
);

ALTER POLICY "tenant admins create own subscription requests"
ON public.platform_subscription_requests
WITH CHECK (
  tenant_id = (SELECT public.current_tenant_id())
  AND requested_by = (SELECT auth.uid())
  AND (SELECT public.is_tenant_admin())
  AND status = 'pending'::text
);

ALTER POLICY "push_subscriptions_delete_own"
ON public.push_subscriptions
USING (
  user_id = (SELECT auth.uid())
  AND (
    (tenant_id IS NULL AND (SELECT public.is_owner()))
    OR tenant_id = (SELECT public.current_tenant_id())
  )
);

ALTER POLICY "push_subscriptions_insert_own"
ON public.push_subscriptions
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND (
    (tenant_id IS NULL AND (SELECT public.is_owner()))
    OR tenant_id = (SELECT public.current_tenant_id())
  )
);

ALTER POLICY "push_subscriptions_select_own"
ON public.push_subscriptions
USING (
  user_id = (SELECT auth.uid())
  AND (
    (tenant_id IS NULL AND (SELECT public.is_owner()))
    OR tenant_id = (SELECT public.current_tenant_id())
  )
);

ALTER POLICY "push_subscriptions_update_own"
ON public.push_subscriptions
USING (
  user_id = (SELECT auth.uid())
  AND (
    (tenant_id IS NULL AND (SELECT public.is_owner()))
    OR tenant_id = (SELECT public.current_tenant_id())
  )
)
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND (
    (tenant_id IS NULL AND (SELECT public.is_owner()))
    OR tenant_id = (SELECT public.current_tenant_id())
  )
);

ALTER POLICY "tenant_assistant_threads_delete_own"
ON public.tenant_assistant_threads
USING (
  owner_id = (SELECT auth.uid())
  AND tenant_id = (SELECT public.current_tenant_id())
  AND (SELECT public.is_tenant_admin())
);

ALTER POLICY "tenant_assistant_threads_insert_own"
ON public.tenant_assistant_threads
WITH CHECK (
  owner_id = (SELECT auth.uid())
  AND tenant_id = (SELECT public.current_tenant_id())
  AND (SELECT public.is_tenant_admin())
);

ALTER POLICY "tenant_assistant_threads_select_own"
ON public.tenant_assistant_threads
USING (
  owner_id = (SELECT auth.uid())
  AND tenant_id = (SELECT public.current_tenant_id())
  AND (SELECT public.is_tenant_admin())
);

ALTER POLICY "tenant_assistant_threads_update_own"
ON public.tenant_assistant_threads
USING (
  owner_id = (SELECT auth.uid())
  AND tenant_id = (SELECT public.current_tenant_id())
  AND (SELECT public.is_tenant_admin())
)
WITH CHECK (
  owner_id = (SELECT auth.uid())
  AND tenant_id = (SELECT public.current_tenant_id())
  AND (SELECT public.is_tenant_admin())
);

ALTER POLICY "users can view their own tenant membership"
ON public.tenant_memberships
USING (
  user_id = (SELECT auth.uid())
  OR (SELECT public.is_owner())
);

ALTER POLICY "user_notifications_select_own"
ON public.user_notifications
USING (
  recipient_user_id = (SELECT auth.uid())
  AND (
    (audience = 'owner'::text AND tenant_id IS NULL AND (SELECT public.is_owner()))
    OR (audience = 'merchant'::text AND tenant_id = (SELECT public.current_tenant_id()))
  )
);

ALTER POLICY "user_notifications_update_own"
ON public.user_notifications
USING (
  recipient_user_id = (SELECT auth.uid())
  AND (
    (audience = 'owner'::text AND tenant_id IS NULL AND (SELECT public.is_owner()))
    OR (audience = 'merchant'::text AND tenant_id = (SELECT public.current_tenant_id()))
  )
)
WITH CHECK (
  recipient_user_id = (SELECT auth.uid())
  AND (
    (audience = 'owner'::text AND tenant_id IS NULL AND (SELECT public.is_owner()))
    OR (audience = 'merchant'::text AND tenant_id = (SELECT public.current_tenant_id()))
  )
);
