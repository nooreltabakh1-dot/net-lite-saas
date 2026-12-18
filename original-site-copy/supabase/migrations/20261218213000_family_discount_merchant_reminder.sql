-- Permit the merchant-scoped family discount expiry reminder in existing notification tables.
ALTER TABLE public.notification_preferences
  DROP CONSTRAINT IF EXISTS notification_preferences_category_check;

ALTER TABLE public.notification_preferences
  ADD CONSTRAINT notification_preferences_category_check
  CHECK (category = ANY (ARRAY[
    'invoice_created',
    'subscription_status',
    'subscription_reminder',
    'customer_activity',
    'line_activity',
    'whatsapp_status',
    'merchant_application',
    'subscription_request',
    'capacity_request',
    'problem_report',
    'payment_proof',
    'scheduled_invoice_batch',
    'problem_report_update',
    'family_discount_expiry'
  ]::text[]));

ALTER TABLE public.user_notifications
  DROP CONSTRAINT IF EXISTS user_notifications_category_check;

ALTER TABLE public.user_notifications
  ADD CONSTRAINT user_notifications_category_check
  CHECK (category = ANY (ARRAY[
    'invoice_created',
    'subscription_status',
    'subscription_reminder',
    'customer_activity',
    'line_activity',
    'whatsapp_status',
    'merchant_application',
    'subscription_request',
    'capacity_request',
    'problem_report',
    'payment_proof',
    'platform_announcement',
    'scheduled_invoice_batch',
    'problem_report_update',
    'family_discount_expiry'
  ]::text[]));
