-- The new WE secondary-coupon reminder category must be allowed by the two
-- category check constraints, or every insert fails and the daily job silently
-- reports a failure instead of a reminder.
-- The legacy activity categories stay listed so historical rows remain valid.
alter table public.user_notifications drop constraint if exists user_notifications_category_check;
alter table public.user_notifications add constraint user_notifications_category_check check (
  category = any (array[
    'invoice_created','subscription_status','subscription_reminder','customer_activity','line_activity',
    'whatsapp_status','merchant_application','subscription_request','capacity_request','problem_report',
    'payment_proof','platform_announcement','scheduled_invoice_batch','problem_report_update',
    'family_discount_expiry','we_secondary_coupon_expiry'
  ])
);

alter table public.notification_preferences drop constraint if exists notification_preferences_category_check;
alter table public.notification_preferences add constraint notification_preferences_category_check check (
  category = any (array[
    'invoice_created','subscription_status','subscription_reminder','customer_activity','line_activity',
    'whatsapp_status','merchant_application','subscription_request','capacity_request','problem_report',
    'payment_proof','scheduled_invoice_batch','problem_report_update',
    'family_discount_expiry','we_secondary_coupon_expiry'
  ])
);
