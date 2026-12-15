-- Allow the platform owner to clear payment evidence only after a request
-- has been approved or rejected. All other request and financial fields remain immutable.
CREATE OR REPLACE FUNCTION public.guard_platform_subscription_request_review()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $function$
BEGIN
  IF (
    to_jsonb(NEW) - ARRAY[
      'status', 'admin_note', 'reviewed_by', 'reviewed_at', 'updated_at',
      'proof_path', 'transfer_from', 'is_bank_transfer', 'merchant_note',
      'payment_method_id', 'payment_method_name_snapshot',
      'payment_method_type_snapshot', 'payment_account_snapshot',
      'payment_instructions_snapshot'
    ]
  ) IS DISTINCT FROM (
    to_jsonb(OLD) - ARRAY[
      'status', 'admin_note', 'reviewed_by', 'reviewed_at', 'updated_at',
      'proof_path', 'transfer_from', 'is_bank_transfer', 'merchant_note',
      'payment_method_id', 'payment_method_name_snapshot',
      'payment_method_type_snapshot', 'payment_account_snapshot',
      'payment_instructions_snapshot'
    ]
  ) THEN
    RAISE EXCEPTION 'لا يمكن تعديل بيانات طلب الاشتراك أو مبلغ الدفع بعد إرساله';
  END IF;

  IF (
    to_jsonb(NEW) - ARRAY[
      'status', 'admin_note', 'reviewed_by', 'reviewed_at', 'updated_at'
    ]
  ) IS DISTINCT FROM (
    to_jsonb(OLD) - ARRAY[
      'status', 'admin_note', 'reviewed_by', 'reviewed_at', 'updated_at'
    ]
  ) THEN
    IF NOT (
      public.is_owner()
      AND OLD.status IN ('approved', 'rejected')
      AND NEW.status IS NOT DISTINCT FROM OLD.status
      AND NEW.proof_path IS NULL
      AND COALESCE(NEW.transfer_from, '') = ''
      AND NOT COALESCE(NEW.is_bank_transfer, false)
      AND COALESCE(NEW.merchant_note, '') = ''
      AND NEW.payment_method_id IS NULL
      AND NEW.payment_method_name_snapshot IS NULL
      AND NEW.payment_method_type_snapshot IS NULL
      AND NEW.payment_account_snapshot IS NULL
      AND NEW.payment_instructions_snapshot IS NULL
    ) THEN
      RAISE EXCEPTION 'لا يمكن تعديل بيانات الدفع إلا للمالك بعد مراجعة الطلب بغرض حذف الإثبات والبيانات الحساسة';
    END IF;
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

REVOKE EXECUTE ON FUNCTION public.guard_platform_subscription_request_review()
FROM PUBLIC, anon, authenticated;
