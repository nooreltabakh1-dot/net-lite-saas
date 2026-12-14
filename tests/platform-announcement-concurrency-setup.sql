-- Test-only delay to force two transactions to race on the same request key.
CREATE FUNCTION public.delay_test_announcement_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.request_id = '30000000-0000-0000-0000-000000000003'::uuid THEN
    PERFORM pg_sleep(1);
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER delay_test_announcement_insert
BEFORE INSERT ON public.platform_announcements
FOR EACH ROW EXECUTE FUNCTION public.delay_test_announcement_insert();
