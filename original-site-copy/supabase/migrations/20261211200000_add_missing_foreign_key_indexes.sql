-- Add covering indexes for foreign keys reported by Supabase's performance advisor.
-- These indexes support tenant-scoped joins and avoid full child-table scans
-- when referenced rows are updated or deleted.
CREATE INDEX IF NOT EXISTS assistant_recipients_tenant_action_fk_idx
  ON public.assistant_recipients (tenant_id, action_id);

CREATE INDEX IF NOT EXISTS assistant_recipients_tenant_customer_fk_idx
  ON public.assistant_recipients (tenant_id, customer_id);

CREATE INDEX IF NOT EXISTS invoice_skips_tenant_subscription_fk_idx
  ON public.invoice_skips (tenant_id, subscription_id);

CREATE INDEX IF NOT EXISTS invoices_tenant_customer_fk_idx
  ON public.invoices (tenant_id, customer_id);

CREATE INDEX IF NOT EXISTS invoices_tenant_subscription_fk_idx
  ON public.invoices (tenant_id, subscription_id);

CREATE INDEX IF NOT EXISTS merchant_issue_reports_submitted_by_fk_idx
  ON public.merchant_issue_reports (submitted_by);

CREATE INDEX IF NOT EXISTS notification_preferences_tenant_fk_idx
  ON public.notification_preferences (tenant_id);

CREATE INDEX IF NOT EXISTS package_history_subscription_fk_idx
  ON public.package_history (subscription_id);

CREATE INDEX IF NOT EXISTS package_history_tenant_customer_fk_idx
  ON public.package_history (tenant_id, customer_id);

CREATE INDEX IF NOT EXISTS package_history_tenant_subscription_fk_idx
  ON public.package_history (tenant_id, subscription_id);

CREATE INDEX IF NOT EXISTS push_subscriptions_tenant_fk_idx
  ON public.push_subscriptions (tenant_id);

CREATE INDEX IF NOT EXISTS subscriptions_tenant_package_fk_idx
  ON public.subscriptions (tenant_id, package_id);

CREATE INDEX IF NOT EXISTS tenant_applications_reviewed_by_fk_idx
  ON public.tenant_applications (reviewed_by);

CREATE INDEX IF NOT EXISTS tenant_assistant_threads_owner_fk_idx
  ON public.tenant_assistant_threads (owner_id);

CREATE INDEX IF NOT EXISTS whatsapp_messages_tenant_customer_fk_idx
  ON public.whatsapp_messages (tenant_id, customer_id);
