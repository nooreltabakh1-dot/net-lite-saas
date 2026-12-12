-- Prevent edits to merchant-submitted financial/request data during owner review.
-- Only review fields may change; the original request and payment evidence remain immutable.
CREATE OR REPLACE FUNCTION public.guard_platform_subscription_request_review()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $function$
BEGIN
  IF (
    to_jsonb(NEW) - ARRAY['status', 'admin_note', 'reviewed_by', 'reviewed_at', 'updated_at']
  ) IS DISTINCT FROM (
    to_jsonb(OLD) - ARRAY['status', 'admin_note', 'reviewed_by', 'reviewed_at', 'updated_at']
  ) THEN
    RAISE EXCEPTION 'لا يمكن تعديل بيانات طلب الاشتراك أو مبلغ الدفع أو إثبات التحويل بعد إرساله';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.reviewed_by IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'يجب تسجيل مالك المنصة الذي نفّذ قرار المراجعة';
    END IF;
  ELSE
    IF NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
      OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at THEN
      RAISE EXCEPTION 'لا يمكن تعديل بيانات المراجعة دون تغيير حالة الطلب';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_platform_subscription_request_review
ON public.platform_subscription_requests;

CREATE TRIGGER trg_guard_platform_subscription_request_review
BEFORE UPDATE ON public.platform_subscription_requests
FOR EACH ROW
EXECUTE FUNCTION public.guard_platform_subscription_request_review();

REVOKE EXECUTE ON FUNCTION public.guard_platform_subscription_request_review()
FROM PUBLIC, anon, authenticated;
