-- Bind every submitted subscription proof to the submitting tenant's private folder.
-- The merchant upload policy already scopes uploads to this folder; this trigger
-- makes the same ownership rule authoritative for the request row itself.
CREATE OR REPLACE FUNCTION public.validate_platform_subscription_request_proof()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, storage
AS $function$
BEGIN
  IF NEW.proof_path IS NULL OR btrim(NEW.proof_path) = '' THEN
    RAISE EXCEPTION 'يجب إرفاق إثبات التحويل قبل إرسال طلب الاشتراك';
  END IF;

  IF (storage.foldername(NEW.proof_path))[1] IS DISTINCT FROM NEW.tenant_id::text THEN
    RAISE EXCEPTION 'إثبات التحويل يجب أن يكون مرفوعًا داخل مجلد النشاط نفسه';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_validate_platform_subscription_request_proof
ON public.platform_subscription_requests;

CREATE TRIGGER trg_validate_platform_subscription_request_proof
BEFORE INSERT ON public.platform_subscription_requests
FOR EACH ROW
EXECUTE FUNCTION public.validate_platform_subscription_request_proof();

REVOKE EXECUTE ON FUNCTION public.validate_platform_subscription_request_proof()
FROM PUBLIC, anon, authenticated;
