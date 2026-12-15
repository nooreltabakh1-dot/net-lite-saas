-- Permanently remove platform-owner audit event storage.
-- Audit history is no longer used by the platform UI or business workflows.

DROP TRIGGER IF EXISTS tenants_platform_audit ON public.tenants;
DROP TRIGGER IF EXISTS tenant_memberships_platform_audit ON public.tenant_memberships;
DROP TRIGGER IF EXISTS tenant_applications_platform_audit ON public.tenant_applications;
DROP TRIGGER IF EXISTS platform_subscriptions_platform_audit ON public.platform_subscriptions;
DROP TRIGGER IF EXISTS platform_subscription_requests_platform_audit ON public.platform_subscription_requests;
DROP TRIGGER IF EXISTS platform_payment_methods_platform_audit ON public.platform_payment_methods;
DROP TRIGGER IF EXISTS merchant_issue_reports_platform_audit ON public.merchant_issue_reports;

DROP TABLE IF EXISTS public.platform_audit_log;
DROP FUNCTION IF EXISTS public.record_platform_audit_event();
DROP FUNCTION IF EXISTS public.prevent_platform_audit_log_mutation();
