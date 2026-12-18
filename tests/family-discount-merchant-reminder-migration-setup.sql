\set ON_ERROR_STOP on
CREATE TABLE public.notification_preferences (
  category text NOT NULL CONSTRAINT notification_preferences_category_check
    CHECK (category IN (
      'invoice_created','subscription_status','subscription_reminder','customer_activity',
      'line_activity','whatsapp_status','merchant_application','subscription_request',
      'capacity_request','problem_report','payment_proof','scheduled_invoice_batch',
      'problem_report_update'
    ))
);
CREATE TABLE public.user_notifications (
  category text NOT NULL CONSTRAINT user_notifications_category_check
    CHECK (category IN (
      'invoice_created','subscription_status','subscription_reminder','customer_activity',
      'line_activity','whatsapp_status','merchant_application','subscription_request',
      'capacity_request','problem_report','payment_proof','platform_announcement',
      'scheduled_invoice_batch','problem_report_update'
    ))
);
